# Development status (for whoever picks this up next)

Last updated: 2026-11-28 (Phases 1–12 done; production migrations through 0021). Feature-by-feature status is in [FEATURE-PARITY.md](FEATURE-PARITY.md).

## Where things run
- **Live app:** https://jobfather.doherty-connor30.workers.dev (Cloudflare Workers, free plan)
- **Database:** Cloudflare D1 `jobfather` (id `e3d69943-bf3f-4479-96e0-1d8f018a87cc`). Applied migrations: 0001–0017.
- **Cron:** every 10 minutes. Runs QuickBooks sync, Google Calendar sync, phone/text jobs, recurring-visit generation, a one-time Stripe webhook upgrade, the automation engine (sweeps → events → runs), then queued campaign messages (20 per run).
- **Repo:** `main` is what's deployed.

## How to work on it
- Run the tests: `npm test` (Node 22+, uses `node:sqlite` to simulate D1 and applies every migration). All must pass before deploying.
- Deploy: `npm run deploy:bundled` with `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` set. It bundles `public/` into the Worker (flat folder, no subfolders). Plain `wrangler deploy` also works where asset upload isn't blocked.
- Migrations: add `migrations/00NN_name.sql`, additive only (new tables or columns with defaults). Apply with `npm run db:remote`, or through the Cloudflare D1 console. If you apply by hand, also run `INSERT INTO d1_migrations(name) VALUES ('00NN_name.sql')`. Check row counts before and after.
- After deploying: `curl https://…/health` should return `{"service":"Jobfather","status":"ok"}`. Then open the app and sign in.
- Service worker: bump `VERSION` in `public/sw.js` whenever app files change.

## Ground rules (from the owner)
- Customers must never see the Jobfather name. Everything customer-facing uses Garbage Gladiators branding (`gg-logo.png`).
- Never activate paid services, send real customer messages, charge cards or change live financial records during testing.
- Never skip failing security or accounting tests to deploy. Don't claim a deploy worked until `/health` and a sign-in are verified.
- Keep the black-and-gold look. Every button must do something real. No fake data in production.
- Don't touch DNS for garbagegladiators.org. The website person manages it.
- Twilio: never buy numbers, start a port or cancel Grasshopper without the owner's approval.

## Code map
| Area | Files |
|---|---|
| Routing, security headers | `src/index.js` |
| Generic CRUD + workflows | `src/worker.js`, `src/workflows.js` |
| Sign-in, sessions, users, two-step sign-in | `src/auth.js`, `src/mfa.js` |
| Customer Hub (client links, approvals, signatures, deposits, quote sending) | `src/hub.js`, `public/hub.js` |
| Notifications bell | `src/notify.js` |
| Team access, job crew, timesheets, crew view | `src/team.js`, `public/team.js` |
| Client email, consent/unsubscribe, campaigns, reviews, referrals | `src/marketing.js`, `public/marketing.js` (email log in `src/email.js`) |
| Reports, Home dashboard, daily briefing | `src/reports.js`, `public/insights.js` |
| Universal search (top bar) | `src/search.js` (UI in `public/app.js`) |
| Settings index, numbering, service areas, notification preferences | `public/admin.js`, `src/numbers.js`, `src/notify.js` |
| Usage & health, error log, daily clean-up, scheduled-task tracking | `src/ops.js` (UI in `public/admin.js`) |
| Features (module on/off, industry presets) | `src/features.js` (UI in `public/admin.js`) |
| Branding (logo, color) for customer pages | `src/documents.js` (`brandLogo`, `brandStyle`, `/brand/logo`, `/brand/theme.css`) |
| Junk removal module (estimator, trucks & maintenance, item library, inventory, dump-ticket photos, accuracy/truck reports) | `src/junk.js`, `public/junk.js` |
| Catalog, packages, custom fields | `src/catalog.js`, `public/catalog.js` |
| Automation engine (rules, runs, sweeps, defaults A–J) and tasks | `src/automations.js`, `public/automations.js` |
| Invoice sending, batch invoicing, line-item deletes | `src/billing.js` (hub invoice page + tips in `src/hub.js`) |
| Checklists (job forms) and job photos | `src/forms.js`, `public/forms.js` |
| Recurring series, day routes, reschedule notices | `src/schedule.js`, `public/schedule.js` (Leaflet in `public/leaflet.*`) |
| Email (Gmail send-only) | `src/email.js` |
| Stripe | `src/stripe.js` |
| QuickBooks | `src/quickbooks.js` |
| Google Calendar | `src/google.js` |
| Phone & texting (Twilio) | `src/comms/*` |
| Printable quotes and invoices | `src/documents.js` |
| Backups | `src/backup.js`, `docs/BACKUPS.md` |
| Staff UI (single-page app) | `public/app.js`, `public/comms.js`, `public/style.css` |

## Done
- **Scrap income:** job page → Scrap income (`job_income`, add/edit/remove; office and owners only). Counted in the Revenue report (own column + total revenue) and Job profitability.
- **Past job import (CSV):** Jobs → Import. Addresses become service addresses only (`properties.service_only=1`: never copied to billing by the trigger or the Addresses task; new clients get no billing address). A Scrap Income column becomes `job_income` (scrap/recycling money: in revenue and job profit, never invoiced). Each row becomes a completed all-day job with a paid invoice + payment (open invoice for “Not paid”, none for $0/“Free”), dated on the job day. Clients matched by phone, email or name, created if missing; addresses matched to existing sites. Silent: inserted events are deleted in the same batch, no Google Calendar push, imported invoices get no reminders. Out of QuickBooks unless ticked (`qb_skip`). **Needs migration 0035 applied before deploying** (QuickBooks sync reads `qb_skip`). Code: `src/jobimport.js`, tests: `test/job-import.test.js`.
- **Client import (CSV):** Clients → Import. Preview first (new / already on file by phone, email or name / errors, with warnings), then adds the new ones with their addresses, notes and original “client since” date. Nothing is texted, emailed or run through automations; clients stay out of QuickBooks unless the box is ticked. Owner and office only. Code: `src/clientimport.js`, tests: `test/client-import.test.js`.
- **Phase 1 (security):** two-step sign-in (authenticator app + recovery codes, owner reset), sign-out clears cached app data, owner backup download.
- **Phase 2 (Customer Hub):**
  - secure expiring and revocable client links
  - quote approval with e-signature, plus decline and request changes
  - optional add-ons chosen by the client
  - view tracking, history and versions
  - Stripe deposits, applied to the invoice
  - sending quotes by text or Gmail
  - auto-create the job on approval
  - notifications bell
  - paying invoices and requesting work from the hub
- **Phase 3 (team):**
  - Owner / Office / Crew access, enforced in `src/index.js` with `crewAllowed`
  - job crew assignments with notifications
  - crew field view: assigned jobs, directions, call client, start/complete, log dump tickets, no prices
  - timesheets: clock in/out, switch job, manual entries, overlap checks, approval, CSV export with formula escaping
  - hourly rates and labor cost (owner only)
- **Phase 4 (scheduling & dispatch):**
  - drag-and-drop week calendar with undo, unscheduled tray, crew filter
  - day view with map (OpenStreetMap), suggested order (nearest neighbour + 2-opt), Google Maps multi-stop link
  - recurring series that create visits about 8 weeks ahead (cron extends them), with no per-visit "booked" text
  - crew notified when their job moves
- **Phase 5 (job forms & photos):**
  - checklist templates with six question types, a starter junk-removal checklist, auto-attach
  - required checklists block "complete" (office PATCH and crew button)
  - before/after photos resized in the browser and stored in D1, or R2 when a `PHOTOS` bucket binding exists
  - photos are excluded from backup files
- **Phase 6 (invoicing & payments):**
  - invoice line items: database trigger copies the approved quote's chosen items; editable on drafts; pushed to QuickBooks line by line
  - jobs without a quote can be invoiced
  - send by text/Gmail via the hub, due dates from payment terms, overdue flags, view tracking
  - batch invoicing
  - hub invoice page with tips via Stripe Checkout (tip kept in `payments.tip_cents`)
  - `charge.refunded` webhook records `payments.refunded_cents`
- **Phase 7 (automation engine):**
  - database triggers write `automation_events` (mirroring `comm_events` plus customer, invoice, quote-view/deposit, assignment, clock-out and sync-failure events)
  - cron sweeps add time-based events with dedupe keys
  - enabled rules turn events into `automation_runs` (unique per rule + event); conditions are re-checked when a run is due
  - approvals, test mode, retries (3 attempts with backoff; 4xx channel problems skip the step instead), step log
  - the engine also runs right after every change (`afterAll` in `src/index.js`), including hub actions and Stripe webhooks
  - defaults A–J are installed switched off
- **Phase 8 (catalog & custom fields):**
  - `catalog_items` table (services, products, packages); `/api/catalog/add-lines` adds lines (packages expand, add-ons come in optional) and recalculates the draft
  - `quote_line_items` / `invoice_line_items` keep `catalog_item_id` and `unit_cost_cents`; the invoice trigger copies them
  - `custom_fields` + `custom_values` on customer/job/quote/invoice, with a crew-visible flag for job fields
- **Phase 9 (reports & dashboard):**
  - `/api/insights/dashboard` (periods in the business time zone; rates only shown with 3+ data points), `/api/insights/briefing`, `/api/reports/:name` and `.csv`
  - revenue = invoices sent; cash = payments received; tips and refunds are kept separate
  - gross profit only counts jobs with recorded costs; net profit isn't claimed
- **Phase 10 (communications & marketing):**
  - `sendEmail(...,{log})` writes `email_log` for every customer email
  - `customers.email_marketing` consent (source + `email_consent_log`), `/u/:token` unsubscribe page (GET confirm, POST one-click) plus List-Unsubscribe headers
  - campaigns: audience preview, the send must confirm the exact eligible count, recipients queued and sent 20 at a time (free-plan outbound-call limit), texts through the outbox with marketing consent
  - review requests (once per 90 days), referrals (`customers.referred_by`)
  - conversation `assigned_to`; templates gained channel and subject
  - `test/frontend-syntax.test.js` guards against front-end syntax errors
- **Phase 11 (junk removal module, optional):**
  - migration 0018: `vehicles`, `vehicle_maintenance`, `jobs.vehicle_id`, `item_library`, `inventory_items` (quote or job), `quotes.estimate` (saved estimate JSON), `expense_receipts` (dump-ticket photos in D1)
  - setting `junk` (rates, margins, `enabled`); turning it off restores the simple job costing calculator and hides the cards; nothing is deleted
  - `calculate()` (pure, tested): loads = max(volume ÷ truck cu yd, weight ÷ payload); disposal = max(min fee × loads, tons × rate); travel = miles × truck cost per mile (or fuel rate); recommended price at the target margin and a minimum profitable price at the minimum margin, rounded up to $5
  - history from completed jobs: real lb per cu yd (after 3+ weighed jobs), invoiced range for similar-sized jobs (±35% volume), estimate weight bias
  - jobs inherit the quote's inventory until the crew records the real one (with dump/donate/recycle/resell/kept)
  - estimated vs actual on each job (weight, loads, disposal, crew hours); crew see no money
  - reports `accuracy` and `vehicles` (contribution = invoiced − job expenses − maintenance − monthly fixed × months)
  - no photo-based weight prediction: weights are editable typical values, labelled as estimates to confirm on site
- **Phase 12A (search & settings):**
  - migration 0019: `quotes.number` / `invoices.number` assigned by triggers from `doc_counters` (existing rows backfilled in creation order, starting at 1001); `users.notify_off`; search indexes
  - `num()` in `src/numbers.js` is the one place that formats quote/invoice numbers (falls back to the short id); QuickBooks `DocNumber` uses the number
  - `/api/numbering` (owner; only moves forward), `/api/search?q=` (crew: own jobs only; conversations follow phone-system access), `/api/account/notifications`
  - company settings gained `defaultServiceName` (replaces hardcoded “Junk removal services” on quotes/hub) and `serviceAreas` (requests outside it are flagged)
  - Settings opens on an “All settings” index
  - fixed: sidebar `nav` CSS leaked into other menus (white text on hover in Reports and Phone settings)
- **Phase 12B (usage, health, retention):**
  - migration 0020: `app_errors` (unexpected 500s and failed background tasks; ids, emails and phone numbers are scrubbed; capped at ~200 rows) and clean-up indexes
  - the cron goes through `runScheduled()`: each task's result is stored in setting `ops_cron` (one write per run), plus a once-a-day `cleanup()` of log data only (expired sessions, login attempts, old activity log, notifications, automation history, optional email bodies, old errors). Business and financial records are never deleted.
  - `/api/ops/usage`: database size vs 500 MB, row counts, file storage, emails today/month vs Gmail's ~500/day, Stripe fee estimate, Twilio estimate (only when connected), AI status, cron health; warnings at 70%/90%, stale cron (>40 min), failing tasks, error bursts
  - Worker requests/CPU and D1 read/write counts aren't readable without a Cloudflare API token; the page points to the dashboard
- **Phase 12C (commercial readiness):**
  - migration 0021: `brand_assets` (uploaded logo). `/brand/logo` (falls back to `/gg-logo.png`) and `/brand/theme.css` (brand color as a stylesheet so customer pages keep `style-src 'self'`) are public
  - hub, documents, quote/invoice emails, the Stripe pay page and the unsubscribe page use the company's name, logo and color; staff-screen text no longer names Garbage Gladiators (the sidebar shows the company name)
  - `features` setting: modules phone, marketing, automations, timesheets, catalog (+ junk via its own switch). Switched-off modules return 404 on the server (check sits after the crew check in `src/index.js`) and are hidden in the app; `/api/auth/me` returns `featuresOff`. A 30-second per-isolate cache is reset on save.
  - industry presets (service name + junk module), billing shown as off
  - `docs/MULTI-TENANT.md`: database-per-company plan, what's ready, what's left
  - regression test: crew still blocked from `/print` and `/oauth`
- **Phase 12D (security & final testing):**
  - `test/lifecycle.test.js`: website request → quote → hub approval and signature → deposit (Stripe webhook) → auto-created job → schedule → crew (start, clock, dump fee, complete) → invoice with the deposit applied → email → card payment → receipt automation → QuickBooks (customer, invoice #1001, payments, expense) → profit report. All outside services are faked, and any other network call fails the test.
  - `test/restore.test.js` with `scripts/restore-from-export.mjs`: a backup restores into a fresh database row for row. Triggers are paused while loading, no automation events fire, numbering continues, and a tampered file can't inject SQL. Restored accounts get the password `!restored`; an owner reclaims theirs with `DEV_PASSWORD` (`src/auth.js`).
  - `test/security-audit.test.js` collects every route from the router: signed-out requests get 401, crew get 403 outside `crewAllowed`, cross-site and non-JSON writes get 403, and security headers are checked on the app, API and hub.
  - The service worker's never-cache list now also covers `/u/` and `/brand/`. The QuickBooks fake moved to `test/qb-helpers.js`.

## Upgrade 2 (usability, reliability, automation): in progress
Audit result: most requested capabilities already existed, so this upgrade mostly reorganizes and extends them. Phases: U1 navigation/Home/Business → U2 invoicing & payments → U3 scheduling → U4 estimating/clients/jobs → U5 communications → U6 customer hub & booking → U7 automations & mobile → U8 polish & verification.
- **U1 (done):**
  - Sidebar has 10 destinations. `GROUPS`/`PARENT` in `public/app.js` map the older routes (which still work) to a destination plus a secondary tab:
    - Home → Tasks
    - Quotes → Job costing
    - Invoices → Payments
    - Business → Reports, Marketing, Timesheets, Expenses, Fleet
    - Settings → Products & services, Automations
  - Home (`public/insights.js`) puts action first: missed calls and unread messages (only for people with phone access), new requests, quotes awaiting approval, ready to invoice and overdue invoices. Then today's jobs with directions, Needs attention, tasks with one-tap done, this month's figures and the goal, and quick-create buttons.
  - The Business overview (`src/business.js`) turns the existing reports into plain-English insights. `PAGES.fleet` lives in `public/junk.js`.
- **U2 (done):** migration 0022.
  - **Sales tax:**
    - setting `tax` (enabled, rate in basis points, QuickBooks tax code); `taxable` on line items; `tax_exempt` and `tax_exempt_id` on customers.
    - `taxFor()` in `src/workflows.js` is the single rate lookup. Recalculation stores the subtotal, tax and total, and hub approval re-taxes the add-ons the client picked.
    - QuickBooks invoices get TAX/NON line codes and a `TxnTaxDetail`. There's a new `tax` report.
  - **Percentage deposits:** `quotes.deposit_pct_bps`, recalculated with the total and on approval.
  - **Progress billing:**
    - the `progress-invoice` workflow creates `kind='progress'` invoices.
    - `job-to-invoice` then makes a `kind='final'` invoice with `credit_cents` / `credit_tax_cents`. Its `tax_cents` is net of the tax already billed, and QuickBooks gets a discount line.
    - the trigger `invoice_lines_from_quote` was recreated to match on the subtotal.
  - **Refunds:** `/api/payments/:id/refund` (owner only). Card refunds go through Stripe with an idempotency key; the later `charge.refunded` webhook sets the same absolute total.
  - **Autopay:**
    - the client opts in at Stripe Checkout (`setup_future_usage=off_session`); we store only Stripe's customer and payment-method ids plus brand and last 4.
    - `chargeSavedCard()` runs when an invoice is sent to an autopay client, or from a button.
    - staff can turn autopay off, never on.
  - **Payment failures:** `payment_failures` → `payment.failed` automation event → default rule K (off by default). New webhook events (`payment_intent.*`, `async_payment_failed`) are added to existing connections by `stripeMaintenance` (version 3).
  - **Receipts:** `/print/receipt/:id` for staff and `/hub/:token/receipts/:id` for the client (their own only).
  - **Reconciliation:** `/api/billing/reconcile`, plus a "Check records" button on Payments.
  - **Tap to Pay:** not possible from a web app. Stripe Terminal's Tap to Pay needs a native iOS/Android app. Instead, "Collect on site" shows a QR code of the client's pay page (works with Apple Pay and Google Pay through Stripe Checkout).
  - **Recurring invoicing:** already handled by automation J (bills each recurring visit).
- **U3 (done):** migration 0023.
  - **Crews and time off:** `crews`/`crew_members`, `jobs.crew_id`, `time_off` (requested/approved/declined), `job_series.rule`/`crew_id`.
  - **`src/dispatch.js`:**
    - crew CRUD
    - `assignCrew` (copies members into `job_assignments`, which stays the source of truth)
    - time off: crew request their own, managers approve
    - `jobConflicts` (overlapping jobs and time off), `rangeConflicts` (week badges), `availability` (free/booked/full/off per person per day)
  - **Custom recurrence:** `parseRule`/`ruleOccurrences`/`describeRule` in `src/schedule.js` handle every N days, every N weeks on chosen weekdays, and every N months on the same date or the nth/last weekday. `frequency` keeps a compatible base value.
  - **Routes:** "appointment order" mode, drive-time estimate and per-leg miles. Free: haversine × 1.3 at 30 mph; no paid maps API.
  - **UI** (`public/dispatch.js`):
    - schedule views Day / Week / Month / Dispatch, plus Crews and Time off pages
    - crew colours and conflict flags on the week view
    - a job page "Crew & availability" card
    - crew members request time off from their timesheet page
- **U4 (done):** migration 0024.
  - **Database:** `disposal_sites`, `jobs.trailer_id`/`disposal_site_id`/`instructions`, `customers.notes`.
  - **Estimator:**
    - `vehicleIds` (a truck plus a trailer: capacities and per-mile costs add up, in the order chosen)
    - `siteId` (the site's rate and minimum override the defaults; the default site's distance pre-fills miles to the dump)
    - an equipment list from setting `junk.equipment`
    - the 5 closest comparable past jobs
  - **Quotes:** "Estimate with items" on draft quotes opens `#/estimator?quote=ID` → "Apply to quote" adds a line, the internal cost and the saved estimate. The quotes list has "Estimate a job".
  - **Jobs:** truck, trailer and disposal site on each job; the truck report splits a shared job between truck and trailer. The Job Description is editable on the job page and shown on the crew's phone.
  - **Clients** (`src/records.js`, `public/records.js`): `/api/customers/:id/summary` (lifetime revenue, paid, balance, jobs, average, first/last job, referrals, payments, photos across jobs) and internal notes.
  - **Privacy:** costs stay staff-only, since crew can't open quotes, summaries or sites.
- **U5 (done):** migration 0025.
  - **Database:** `email_log` gained direction, thread_id, message_id, from_email and read_at, plus a unique index on provider_id. The old CHECK limits on kind/status mean inbound rows use kind 'manual', status 'sent', direction 'in'.
  - **Gmail reply sync** (`src/inbox.js`):
    - opt-in through `/oauth/google/start?replies=1` (adds the `gmail.readonly` scope; owner only).
    - the cron task "Email replies" uses Gmail's history API and handles at most 15 messages a run, with a `seen` list so non-client mail can't stall it.
    - keeps mail only from known clients (matched by our thread first, then the sender's address) and strips quoted text.
  - **Replying:** `/api/inbox/:id/reply` sends in the same Gmail thread (threadId and In-Reply-To). Sent emails now record their Gmail threadId.
  - **UI:**
    - Communications → Email (`public/inbox.js`) works without Twilio or phone access, and Communications stays in the sidebar even when the phone module is off.
    - Home shows a "Client emails" tile, plus a new notification group for email replies.
    - the client page lists received replies.
  - **Twilio:** the setup wizard has a progress summary. Conversation → client/request/quote/job already existed.
  - **Google caveat:** `gmail.readonly` is a restricted scope. With a Google Workspace account, set the OAuth app to *Internal* (no Google review, tokens don't expire). With a personal Gmail in "Testing" mode, Google expires the sign-in every 7 days, so reconnect weekly or publish the app (restricted scopes then need Google's paid security review).
- **U6 (done):** migration 0026 (`job_photos.shared`, `jobs.booked_online`).
  - **Online booking** (`src/booking.js`, off by default): Settings → Company → Online booking (owner only) sets bookable services, each "Book instantly" or "Estimate visit first", slot spacing, minimum notice, days ahead and how many jobs can run at once. Slots come from the business hours in the phone settings and skip times already at capacity. Booking re-checks the slot (a taken slot is refused), creates a request plus a scheduled job marked booked online, and notifies the team.
  - **Shared photos:** job photos are private until "Share all with client" on the job page; the hub shows shared photos only to that job's client (`/hub/:token/photos/:id`).
  - Receipts, autopay, quote approval with optional items and deposits in the hub came from U2 and earlier phases.
- **U7 (done):** migration 0027.
  - **New workflows** (all off by default): L repeat-customer check-in (a task only, nothing sent), M vehicle maintenance due (from the fleet's next-service dates), N daily owner briefing email (6 AM) and O weekly summary email (Monday 7 AM), both sent to the company email in Settings → Company via the new "Email me" action. Briefing/summary events are only created while such an automation is on, once per local day. Existing A–K already cover missed calls, new requests, quote reminders, confirmations/reminders, completion → invoice, overdue, payment failure and review requests; on-my-way texts are under Settings → Phone → Automations.
  - **Easier to read:** every workflow shows a plain-English sentence ("When … wait … if … → …"); money conditions are entered in dollars.
  - **Phone/desktop alerts** (`src/webpush.js`): standard Web Push, free, no account. The server key pair is generated on first use and stored encrypted; payloads are encrypted per device (RFC 8291). Alerts follow the bell's rules (crew get only their own; switched-off groups are skipped); only notifications from the last hour are pushed; dead devices are removed. Turn on in Settings → Account → Alerts on this device. iPhone needs the app added to the Home Screen first (iOS 16.4+).
  - **Clock-in location:** off unless the employee turns it on for themselves (Settings → Account). Taken only at the moment of clock in/out, never in between; shown on timesheets with an OpenStreetMap link.
  - **Mobile:** bottom tab bar on phones (Home, Schedule, Jobs, Inbox, More; crew get their own pages), 44px touch targets, offline/weak-connection banner, the menu closes on navigation.
- **Email quote requests + Drive storage (done):** migration 0028.
  - `src/emailrequests.js` reads the Gravity Forms notification emails during the Gmail sync (matched by sender and an optional subject). It parses the HTML table or plain "Label: value" text and creates the client and request through the same code as the website intake. Each request is created only once (`gmail:<id>` external id, plus a same-client/same-text check against the snippet path).
  - Photos are stored as pointers (Gmail attachment part or website URL) in `request_photos`, or as a Drive copy when Drive storage is on. Requests link to quotes (`quotes.request_id`) and so to jobs; crew see them only on their assigned jobs.
  - `src/drive.js` is optional Google Drive storage with the drive.file scope: a folder per job for photos and tickets, a move-existing tool, delete sync, and a fallback to the database if Drive fails.
- **Billing vs site addresses (done):** migration 0030.
  - **Billing address:** `customers.billing_*` holds the address in parts. It's used for invoices and quotes ("Bill to") and is the only address sent to QuickBooks.
  - **Site addresses:** properties gain parts (street, unit, city, state, zip). `properties.address` stays the one-line address used by maps, Google Calendar, routes and dispatch; it's rebuilt from the parts, and older one-line addresses are split into parts on write. A duplicate site for the same client returns the existing property.
  - **Supporting changes:** `src/address.js` holds the shared helpers. Address search returns the separate parts. A changed site address is looked up on the map again.
  - **QuickBooks:** BillAddr ↔ billing address. ShipAddr becomes a site (`qb_ship=1`); with no ShipAddr, the billing address is used as the site unless it's a PO box. Matching is by qb_id, then name, then a unique email, so there are no duplicate clients or sites. A blank QuickBooks address never erases ours.
  - **Leads:** `customers.lead=1` is set for website/email/AI intake. Leads are hidden from the Clients list (Leads tab) and from QuickBooks push. Triggers clear the flag when a quote or job is created.
  - **UI:**
    - a Billing & Site Address form with a "different site" checkbox wherever clients are created (Clients, inline "Add new client" in job/quote/request forms, quick quote);
    - billing-only fields on Edit client, and site fields on properties;
    - "Service location" pickers;
    - a Contact information card;
    - "Instructions for the crew" renamed to **Job Description** (same `jobs.instructions` field), now on the Create/Edit job form too.
- **Billing defaults to site; price drives the invoice (done):** migration 0031.
  - **Billing default:** a trigger copies a client's first site into an empty billing address and sets `billing_from_site=1`. Typing a billing address clears the flag.
    - The cron task "Addresses" splits older one-line sites into parts and fills empty billing addresses for existing clients.
    - QuickBooks protection: a defaulted billing address gives way to QuickBooks' own, and is never pushed over an existing QuickBooks customer's billing address.
  - **Price → invoice:** changing `jobs.price_cents` on a job without a quote updates its draft invoice's single line and recalculates tax. Sent invoices and hand-edited (multi-line) ones are left alone, and the response reports them.
- **Team accounts (done):** migration 0032 adds `users.email` (unique, case-insensitive), `users.approved` and `password_resets` (token hashes only; reset 1 h, invite 7 d; single use).
  - **Sign-in and sign-up:** sign in with email or username. Self sign-up (`/api/auth/signup`) creates crew accounts that need owner approval, is rate-limited per IP, and gives the same answer for existing emails.
  - **Password links:** forgot-password (`/api/auth/forgot`) never reveals who has an account. If email can't be sent, it tells the owners. A reset signs the person out everywhere.
  - **Owner tools:** add by email with an invite link, email or copy reset links, and approve or decline sign-ups.
  - **Backups and setup:** backups include emails but never reset links. The first owner bootstrap now only checks that no owner exists, so pending sign-ups can't block it.
- **Home base, dump site and mileage (done):** migration 0033 (geo/drive caches). Company `homeBase` (truck yard) starts and ends day routes and job mileage. `src/distance.js` uses Photon for addresses and OSRM for road miles (free, cached), and falls back to straight-line × 1.3. The estimator's Job address fills home base → job → dump → home base: miles = home→job + (2×loads−1)×job↔dump + dump→home. Dump sites get their miles from the home base automatically.
  - **Key locations:** home base 160 Crescent Rd, Fairport, NY 14450. Dump: Alpco, 846 Macedon Center Rd, Macedon, NY 14502.

## Not done yet (in the owner's order)
1. **Phase 1 leftovers:**
   - keep splitting `public/app.js` into modules (`public/team.js` is the pattern: import shared helpers from `window.JF`)
   - custom fields and multi-tenant preparation in the database
2. **Phase 3 leftovers:** custom permission sets.
3. **Phase 4 leftovers:** custom recurrence rules, a time-grid day view with drag to change time, live-traffic routing (would need a paid maps API, so not without approval).
4. **Phase 5 leftovers:** signature question type, conditional questions. To move photos to R2: the owner enables R2 in the Cloudflare dashboard (needs a payment method; 10 GB free), creates a bucket and adds a `PHOTOS` binding in `wrangler.toml`. New photos then go to R2 automatically.
5. **Phase 6 leftovers:** saved cards / autopay, late fees, in-app refunds, invoice reminder emails (with the automation engine).
6. **Phase 7 leftovers:** "employee running late" (needs GPS/arrival data), "payment failed" (Stripe `payment_intent.payment_failed`), email review requests with unsubscribe (Phase 10).
7. **Phase 8 leftovers:** sales tax on quotes/invoices (with QuickBooks tax codes), custom fields on printed documents and in search, mapping catalog items to separate QuickBooks products.
8. **Phase 9 leftovers:** saved / emailed reports, sales tax report (after tax support), employee time off / availability calendar.
9. **Phase 10 leftovers:** receiving email replies in Jobfather, referral rewards, open/click tracking (would need a tracking domain), collecting email consent on the website form.
10. **Phase 11 leftovers:** photo-based volume guesses (would need an AI service, so only with approval and spending limits), per-dump-site rates, fuel log from receipts, separate truck/trailer combinations on one job.
11. **Phase 12 leftovers:** actual multi-company hosting (see docs/MULTI-TENANT.md), sales tax settings. Billing must stay off unless the owner approves.

## Known limitations
- Phone features and texting need Twilio set up and A2P approval. See `docs/PHONE-SETUP.md`.
- Gmail sending needs the Google connection redone with the Gmail permission. See `docs/CUSTOMER-HUB.md`.
- D1 Time Travel keeps only 7 days on the free plan. Download a backup monthly.
