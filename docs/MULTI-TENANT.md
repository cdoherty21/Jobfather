# Offering Jobfather to other businesses (multi-company plan)

Status: **prepared, not active.** Jobfather runs one company today (Garbage Gladiators). Nothing here is
switched on, and no one is billed. This page records how the app is already set up for other companies, and
what would still need doing.

## What's already in place

| Need | How it's handled today |
|---|---|
| Company-specific branding | Company name, tagline, contact details, logo upload and brand color (Settings → Company → Branding). Customer-facing pages, documents, emails and payment pages read them; the Jobfather name is never shown to customers. |
| Company-specific settings | Every setting lives in that company's own database (`settings` table): rates, numbering, hub options, automations, templates, retention. |
| Company-specific integrations | Stripe, QuickBooks, Google and Twilio keys are stored encrypted in the company's own database (`APP_ENCRYPTION_KEY`). There are no shared integration accounts. |
| Different industries | Settings → Features → Industry sets the service name and turns trade tools on or off. Trade-specific wording (e.g. "junk removal") comes from settings, not code. |
| Optional industry modules | Junk removal tools are a module with their own switch. |
| Configurable feature access | Settings → Features turns Phone, Marketing, Automations, Timesheets, Products & services and Junk removal on or off. Switched-off modules are refused by the server (404), not just hidden. Changes reach every server within about 30 seconds. |
| Subscription management (future) | `features.plan` exists but billing is **off**. Nothing charges anyone. |

## Recommended model: one database per company

Cloudflare D1 makes "one database per company" the safest way to keep companies apart:

- **Strict isolation by construction.** A company's requests only ever touch its own database, so one company's
  data can't leak into another's through a missing `WHERE company_id=…`. The code already only uses `env.DB`,
  so no query needs changing.
- **Per-company backup and restore.** D1 Time Travel and the owner export work per database.
- **Limits per company.** Each D1 database gets its own 500 MB on the free plan (paid plans allow more
  databases and larger sizes).

What would need building:

1. **Company registry.** A small separate D1 database (or KV) mapping hostnames to companies:
   `companies(id, slug, hostname, d1_database_id, status, plan, created_at)`.
2. **Routing.** In `fetch`, look up the hostname (e.g. `acme.jobfather.app` or a custom domain) and hand the
   request to that company's database. Two options:
   - Cloudflare **Workers for Platforms** (dispatch namespaces): one Worker script per company, each with its
     own D1 binding. This is the cleanest isolation, and it's a paid Cloudflare product.
   - A single Worker that picks the D1 database per request through the D1 HTTP API. This works on the free
     plan but is slower and needs an API token. It's not recommended beyond a handful of companies.
3. **Separate secrets per company.** Each company needs its own `APP_ENCRYPTION_KEY` (and session-cookie
   scope), so one company's stored keys can't be decrypted with another's.
4. **Sign-up and provisioning.** Create the database, run `migrations/` against it, create the owner account,
   then hand over to the owner, who starts on Settings → Features → Industry.
5. **Background tasks.** The 10-minute cron would loop over active companies (or each company's Worker would
   have its own cron under Workers for Platforms).
6. **Migrations at scale.** A script that applies new migrations to every company database and stops on the
   first failure. Migrations are additive (see the rule in DEVELOPMENT-STATUS.md), so older code keeps working
   against an upgraded database.
7. **Billing (only with approval).** Stripe Billing subscriptions on the platform's own Stripe account, with a
   webhook that sets `companies.plan` / `status`. A company's own Stripe account (for its customers' payments)
   stays separate. **Do not activate without the owner's explicit approval.**

## Things to fix before a second company is added

- `public/index.html` and the login page say "Garbage Gladiators" until the company name loads. Make the
  login page read the company name from the registry.
- The default settings in `src/documents.js` (`COMPANY_DEFAULTS`) and the phone greetings in `src/comms/core.js`
  are Garbage Gladiators' defaults. A new company should start blank and set its own.
- `/gg-logo.png` is the built-in fallback logo. A new company should have no logo until it uploads one.
- The website intake form mapping (`src/intake.js`) is tuned to the Garbage Gladiators Gravity Forms fields.
- Costs: at Cloudflare's free-plan limits (100,000 requests a day per account), more than a few active
  companies would need the Workers Paid plan (currently $5/month, check current pricing). Twilio, Stripe and
  Google are per company and paid by each company.
