# Jobfather
Private operations software for Garbage Gladiators (junk removal only).

Sign-in with named accounts (owner/member roles), Stripe card payments, QuickBooks Online sync and a Google Calendar feed. Team guide: docs/HANDOVER.md.

## Setup
1. npm install
2. npm test
3. Create a dedicated D1 development database on Cloudflare free tier; add a [[d1_databases]] section to wrangler.toml with binding = "DB", database_name = "jobfather", and the actual database_id.
4. npm run db:local
5. Create an ignored .dev.vars containing DEV_PASSWORD with a randomly generated ASCII password of at least 24 characters.
6. npm run dev; authenticate as owner with that password.

Before remote preview: apply migrations to the dedicated remote database, configure DEV_PASSWORD using wrangler secret put DEV_PASSWORD, enable workers_dev only after reviewing access controls, then deploy. Keep preview_urls disabled. Prefer Cloudflare Access as additional protection. No production deployment until role-based authorization, audit logging, backup/restore, security and accounting tests pass.

## Implemented source
Responsive field-service UI: home dashboard with workflow pipeline and today's visits, client records with properties and history, request/quote/job/invoice detail pages with status actions, slide-over create/edit forms, status filter tabs, client search, weekly schedule calendar, per-job cost and profit tracking, quote costing calculator, click-to-call, integration status placeholders. D1 API with prepared statements and development-only Basic authentication. No live integrations; no payments API. Schedule and record selectors have preview limits. Quote line items (required and optional) with a draft-only total recalculation workflow. Manual cash/check payment recording with idempotency keys; invoice status (partial/paid) and outstanding balance are derived from the payment ledger, and invoices with payments are locked. Stripe payments are not accepted manually. No deletion or public endpoints except health.

Tests: `npm test` runs unit tests plus integration tests that apply the real migrations to an in-memory SQLite database (node:sqlite, Node 22.13+).

See DEVELOPMENT-STATUS.md (what's next) and FEATURE-PARITY.md (feature status). Client hub: docs/CUSTOMER-HUB.md. Backups: docs/BACKUPS.md. Do not commit secrets or enable paid services without approval.

## Accounts and secrets
- First sign-in: username `owner` with the `DEV_PASSWORD` secret creates the owner account. After that, accounts are managed in Settings, and DEV_PASSWORD is no longer used for sign-in.
- `APP_ENCRYPTION_KEY` (32 random bytes, base64url) encrypts stored Stripe/QuickBooks credentials. If it is lost or changed, reconnect Stripe and QuickBooks.
- Cron trigger (every 30 minutes) runs QuickBooks auto-sync.

## Deploying
- `npm run deploy` deploys with static assets (normal).
- `npm run deploy:bundled` bundles public/ into the Worker. Use it where asset upload is blocked, e.g. behind a proxy that injects credentials.
- Apply new migrations to the remote D1 database before deploying code that needs them.

## Customer-facing branding
Customers only ever see Garbage Gladiators branding: the payment page (/pay/...), the Stripe Checkout product name, and anything synced to QuickBooks. To serve payment links from your own domain, add the domain to Cloudflare, attach e.g. `pay.garbagegladiators.com` to this Worker as a Custom Domain, and set the `CUSTOMER_URL` var. That host serves only payment pages; everything else returns 404.

## Installable app (PWA)
`public/manifest.webmanifest`, iOS meta tags in `index.html`/`login.html`, safe-area CSS, and `public/sw.js`, a service worker. The service worker caches only the app shell (HTML/CSS/JS/icons, network-first with a 3 s fallback). `/api` and other dynamic routes are never cached. Every deploy reaches installed apps automatically: app files are fetched network-first, and when the app returns to the foreground it asks the service worker to compare the live `/`, `/app.js` and `/style.css` with its saved copies. If they differ it reloads, or offers a Reload button when a form is open. If you change `SHELL` or the logic in `sw.js`, bump its `VERSION`. Changes to the app icon or name require deleting and re-adding the Home Screen icon (an iOS limitation). Icons: `python3 scripts/make-icons.py` regenerates them from `design/jobfather-logo.webp`.

## Business phone & texting (Twilio)
Calls, texts/MMS, voicemail, automations and usage tracking built in; replaces Grasshopper. Setup: `docs/PHONE-SETUP.md`. Number transfer checklist: `docs/PHONE-MIGRATION.md`.

### Code layout (`src/comms/`)
- `twilio.js` is the only Twilio-specific module: REST over fetch, webhook signatures, access tokens, TwiML. To add another provider (e.g. Telnyx), implement the same functions.
- `core.js`: settings, E.164 normalization, caller identification, permissions, counters, business and quiet hours.
- `setup.js`: connect/test/disconnect, number selection with automatic webhook configuration, registration status, settings validation.
- `voice.js`: inbound routing, voicemail, recording, missed calls, outbound browser calls, call-my-cell-first, access tokens.
- `messaging.js`: the outbox. Every outgoing text passes registration, consent, opt-out, quiet hours, caps and dedupe here. Also inbound texts and STOP/START handling.
- `automations.js`: 15 automations driven by DB-trigger events (`comm_events`) and time-based scans.
- `usage.js`, `maintenance.js`, `ai-receptionist.js` (off; no paid AI), `routes.js`.

### Operations
- Migration `0008_communications.sql` must be applied before deploying this code.
- The cron trigger (every 10 minutes) runs failed-webhook recovery, automations, the outbox and daily retention.
- Credentials are stored encrypted (APP_ENCRYPTION_KEY). Webhooks are verified with the Twilio Auth Token. Media is streamed through authenticated endpoints.
- Browser calling uses the Twilio Voice JS SDK 2.19.0 (`public/twilio-voice.min.js`, Apache-2.0, see `third_party/`). The CSP allows `*.twilio.com` for its websocket and audio.
- Tests use an in-memory fake of the Twilio API (`test/comms-helpers.js`); no real Twilio calls are made.
