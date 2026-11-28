# Feature parity: Jobber → Jobfather

This is a living tracker. Each row maps a public Jobber feature page to what Jobfather actually does.
Functionality is reproduced originally from Jobber's public descriptions: no Jobber code, text or branding is copied.

**Status values**
- **Missing**: nothing built.
- **Planned**: designed, not started.
- **In development**: partly built, not usable end to end.
- **Implemented, unverified**: works in automated tests, but not yet used with the real outside service.
- **Tested & working**: automated tests pass and it was checked in a real browser or against the live deployment.
- **Exceeds Jobber**: does something Jobber's public page doesn't describe.

**Column meanings**
- **Back / Front / Tests**: ✅ done, ◐ partial, — none.
- **Cost**: what it adds to the monthly bill. "Free" means it runs inside the Cloudflare free tier.

Last updated: 2026-11-28, after Phase 12 (search, numbering, usage & health, features, branding, final testing; migrations up to 0021).

## Clients, requests and quotes

| Jobber feature | Jobfather equivalent | Status | Back | Front | Tests | Depends on | Cost | Limitations |
|---|---|---|---|---|---|---|---|---|
| [CRM](https://www.getjobber.com/features/field-service-crm/) | Clients, properties, client page with quotes / jobs / invoices / balance, comms timeline, search by name/email/phone | Tested & working | ✅ | ✅ | ✅ | — | Free | No tags, custom fields or client notes field yet |
| [Request form](https://www.getjobber.com/features/quote-request-form/) | Website "Get A Quote" form → Requests (with photos, town, referral, SMS consent); clients also request work from their hub | Tested & working | ✅ | ✅ | ✅ | Website snippet installed by web person | Free | No embeddable Jobfather-hosted form yet; no on-site assessment scheduling ([#section_on-site-assessments](https://www.getjobber.com/features/quote-request-form/#section_on-site-assessments)) |
| [Online booking](https://www.getjobber.com/features/online-booking/) | Clients book from their hub: owner picks bookable services (instant or estimate visit first), slot spacing, notice, days ahead and capacity; slots follow business hours and existing jobs; double-booking re-checked; team notified. Shared job photos in the hub | Tested & working | ✅ | ✅ | ✅ | — | Free | Off by default; no public (non-client) booking page |
| [Quotes](https://www.getjobber.com/features/quotes/) | Line items, totals, margin, GG-branded print/PDF | Tested & working | ✅ | ✅ | ✅ | — | Free | No product catalog yet (phase 8) |
| [Optional line items](https://www.getjobber.com/features/quotes/#section_optional-line-items) | Optional add-ons the client ticks in the hub; live total; server recalculates on approval | Tested & working | ✅ | ✅ | ✅ | — | Free | |
| [Quote approvals](https://www.getjobber.com/features/quotes/#section_quote-approvals) | Client hub approve / decline / request changes, typed e-signature with name, time, IP, device and document fingerprint; team notified; job auto-created | Tested & working | ✅ | ✅ | ✅ | — | Free | Typed-name signature (no drawn signature) |
| Quote deposits (part of quote approvals) | Deposit amount per quote, paid through Stripe Checkout on approval, confirmed only by signed webhook, applied to the invoice automatically | Implemented, unverified | ✅ | ✅ | ✅ | Stripe connected | Stripe fees only (2.9% + 30¢) | Fixed amount only (no percentage yet) |
| Quote revisions / view tracking | Version history, snapshot of each sent version, first-view tracking and notification | Exceeds Jobber | ✅ | ✅ | ✅ | — | Free | |
| [Automated quote follow-ups](https://www.getjobber.com/features/quotes/#section_automated-quote-follow-ups) | "Quote follow-up" text automation (off by default) | Implemented, unverified | ✅ | ✅ | ✅ | Twilio + A2P approval | Twilio per text | Text only; email follow-ups not yet |
| [Markups](https://www.getjobber.com/features/quotes/#section_markups) | Catalog items: set price from cost + markup %, margin shown; quotes show catalog cost of chosen items and can use it as the estimated cost; job costing calculator | Tested & working | ✅ | ✅ | ✅ | — | Free | |
| Products & services catalog | Services, products and packages with categories, units, price, internal cost, margin/markup, taxable flag, add-on flag (comes in optional), active/inactive, picture; pick into quotes and invoices; lines remember catalog item and cost | Tested & working | ✅ | ✅ | ✅ | — | Free |  |
| Custom fields | Text / number / date / pick-one / yes-no fields on clients, jobs, quotes and invoices; job fields can be shown to crew | Tested & working | ✅ | ✅ | ✅ | — | Free | Not yet searchable or on printed documents |
| [Consumer financing](https://www.getjobber.com/features/quotes/#section_consumer-financing) | — | Missing | — | — | — | A financing partner (paid) | — | Not planned without approval |

## Jobs, scheduling and team

| Jobber feature | Jobfather equivalent | Status | Back | Front | Tests | Depends on | Cost | Limitations |
|---|---|---|---|---|---|---|---|---|
| [Jobs](https://www.getjobber.com/features/jobs/) | Jobs from approved quotes, statuses, all-day / multi-day, expenses, profit; recurring series (weekly / every 2 weeks / monthly) that create visits ~8 weeks ahead, each invoiceable at the per-visit quote price | Tested & working | ✅ | ✅ | ✅ | — | Free | A visit is a separate job (no multi-visit job container); no custom recurrence like "2nd Tuesday" |
| [Scheduling](https://www.getjobber.com/features/scheduling/) | Week calendar with drag-and-drop (with undo), unscheduled tray, crew filter, day view with map, suggested driving order from the shop and one-tap Google Maps multi-stop route; crew notified when their job moves; Google Calendar push, ICS link | Tested & working | ✅ | ✅ | ✅ | Business address in Settings → Company | Free (OpenStreetMap tiles, Photon geocoding) | Drag-and-drop on computers (phones use Edit); route order uses straight-line distance, not live traffic; Google Maps link holds up to 9 stops |
| [Work orders / forms](https://www.getjobber.com/features/work-order-management-software/) | Checklist builder (checkbox, yes/no, text, number, pick-one, photo-required), one-click junk-removal starter checklist, auto-add to every job, "required before complete" enforced on the server, filled in by crew on phones, answers frozen per job | Tested & working | ✅ | ✅ | ✅ | — | Free | No signature field or conditional questions yet |
| Job photos (part of work orders) | Before / after / other photos, resized on the phone (~250 KB), private to the job's team, count toward photo questions | Tested & working | ✅ | ✅ | ✅ | — | Free in the database (~2,000 photos); switches to R2 automatically if a bucket is bound | No photo markup; not yet shown to clients in the hub |
| [Team management](https://www.getjobber.com/features/team-management/) | Owner / Office / Crew access (enforced on the server), job assignments with notifications, crew field view without prices, hourly rates, activity log | Tested & working | ✅ | ✅ | ✅ | — | Free | Three fixed levels (no custom permission sets yet); no GPS |
| [Automatic time tracking](https://www.getjobber.com/features/automatic-time-tracking-software/) | Clock in/out (per job or general), switch job, manual corrections, approvals, CSV export, labor hours and cost per job | Tested & working | ✅ | ✅ | ✅ | — | Free | Location stamp at clock in/out with each employee's consent (OpenStreetMap link); no automatic geofenced start/stop; no payroll export formats beyond CSV |
| On-my-way texts ([Jobs](https://www.getjobber.com/features/jobs/)) | "On my way" button and automation | Implemented, unverified | ✅ | ✅ | ✅ | Twilio | Twilio per text | |

## Invoicing and payments

| Jobber feature | Jobfather equivalent | Status | Back | Front | Tests | Depends on | Cost | Limitations |
|---|---|---|---|---|---|---|---|---|
| [Invoicing](https://www.getjobber.com/features/field-service-invoicing-software/) | Invoices with line items (copied from the approved quote, editable on drafts), jobs without a quote, due dates from payment terms + overdue flags, send by text / Gmail via the client hub, view tracking, GG-branded print/PDF, payment ledger | Tested & working | ✅ | ✅ | ✅ | — | Free | No recurring/auto-billing; no late fees |
| [Batch invoicing](https://www.getjobber.com/features/field-service-invoicing-software/#section_batch-invoicing) | Invoice all completed jobs at once, optionally sending them (unpriced ones stay as drafts) | Tested & working | ✅ | ✅ | ✅ | — | Free | |
| [Invoice reminders](https://www.getjobber.com/features/field-service-invoicing-software/#section_invoice-reminders) | Invoice delivery / reminder text automations | Implemented, unverified | ✅ | ✅ | ✅ | Twilio | Twilio per text | Email reminders not yet |
| [Payments](https://www.getjobber.com/features/field-service-credit-card-processing/) | Pay from the client hub (Stripe Checkout) with optional tips, payment links, signed webhooks, cash/check recording, deposits, refunds made in Stripe recorded automatically, payment notifications | Implemented, unverified | ✅ | ✅ | ✅ | Stripe key | Stripe fees (2.9% + 30¢) | No saved cards/autopay; refunds are issued in Stripe, not in-app; tips not sent to QuickBooks |
| Sales tax | Tax rate setting, taxable/non-taxable lines, tax-exempt clients with certificate number, tax on quotes, invoices, hub and documents, QuickBooks tax codes, sales tax report | Tested & working | ✅ | ✅ | ✅ | QuickBooks (optional) | Free | One rate (no multi-jurisdiction rates); QuickBooks Automated Sales Tax may recalculate |
| Progress invoicing | Bill a percentage of an approved job before it's finished; final invoice subtracts it | Tested & working | ✅ | ✅ | ✅ | — | Free | |
| Automatic payments | Client opts in at checkout; saved card (held by Stripe) charged when invoices are sent; staff can stop it; declines notify and can trigger an automation | Tested & working | ✅ | ✅ | ✅ | Stripe | Stripe fees | |
| Refunds & receipts | In-app refunds (card through Stripe, cash/check recorded), printable receipts for staff and in the client hub, money-records reconciliation check | Tested & working | ✅ | ✅ | ✅ | Stripe for cards | Free | |
| Tap to Pay | "Collect on site" QR code to the client's pay page | Exceeds-alternative | ✅ | ✅ | ◐ | Stripe | Stripe fees | True Tap to Pay needs a native app (Stripe Terminal); not possible in a web app |
| Crews, time off & dispatch | Named crews booked in one tap, time off with requests/approval, conflict detection (double-booking, time off), daily availability board, month view, custom repeat patterns (every N days/weeks on chosen days, nth weekday monthly), route in shortest-drive or appointment order with drive-time estimate | Tested & working | ✅ | ✅ | ✅ | OpenStreetMap (free) | Free | No live traffic |
| Estimating in quotes (exceeds Jobber) | Junk removal estimator inside the quote workflow: items, weight/volume, truckloads for truck + trailer, labor, disposal by facility, fuel, equipment, recommended and minimum price, margin, comparable past jobs; learns real lb/yd from completed jobs | Tested & working | ✅ | ✅ | ✅ | — | Free | Photo-based volume guessing not built (would need paid AI) |
| Client record | Contact, properties, notes, requests, quotes, jobs, invoices, payments with receipts, photos across jobs, emails, calls/texts, custom fields, lifetime revenue, referrals | Tested & working | ✅ | ✅ | ✅ | — | Free | |
| [Job costing](https://www.getjobber.com/features/job-costing-software/) | Expenses per job (dump fees by weight etc., crew can log from the field), labor cost from timesheets, estimated vs actual profit. Junk removal module (optional): estimator with item weights, loads per truck, travel, disposal, recommended and minimum profitable price, learning from past jobs; trucks with maintenance; job inventory with donate/recycle; dump-ticket photos; estimated vs actual; estimate accuracy and truck profitability reports | Tested & working | ✅ | ✅ | ✅ | — | Free | No photo-based volume estimates |
| QuickBooks integration | Two-way clients; push invoices (line by line), payments, expenses | Implemented, unverified | ✅ | ✅ | ✅ | Intuit app keys | Free | |

## Client experience and communication

| Jobber feature | Jobfather equivalent | Status | Back | Front | Tests | Depends on | Cost | Limitations |
|---|---|---|---|---|---|---|---|---|
| [Client Hub](https://www.getjobber.com/features/client-hub/) | Private GG-branded hub: quotes (approve/sign/add-ons/deposit), invoices (pay), upcoming appointments, request work; expiring, revocable links | Tested & working | ✅ | ✅ | ✅ | Stripe for online payment | Free | No tips or referrals; no client login (link-based) |
| [Customer communication](https://www.getjobber.com/features/customer-communication-management/) | Business phone & texting (Twilio): calls in browser, forwarding, voicemail, two-way texts, 15 automations, consent/STOP handling | Implemented, unverified | ✅ | ✅ | ✅ | Twilio + A2P | ~$11–13/mo typical | See docs/PHONE-SETUP.md |
| Email messaging | Email any client from their page (templates, merge fields) plus quotes, invoices, automations, reviews and campaigns, all from the business Gmail and logged in the client's email history with status | Implemented, unverified | ✅ | ✅ | ✅ | Google reconnect with Gmail permission | Free | Replies arrive in Gmail, not in Jobfather; no open tracking |
| Shared inbox extras | Assign conversations to an employee (with notification), "Assigned to me" filter, text + email message templates, contact preference per client | Tested & working | ✅ | ✅ | ✅ | — | Free | |
| [Real-time notifications](https://www.getjobber.com/features/real-time-notifications/) | Notification bell: quote viewed / approved / declined / changes, deposits, hub requests | Tested & working | ✅ | ✅ | ✅ | — | Free | Phone/desktop alerts via free Web Push (iPhone: Home Screen app, iOS 16.4+) |
| [AI receptionist](https://www.getjobber.com/features/ai-receptionist/) | Prepared, switched off | Planned | ◐ | — | ◐ | Paid AI provider (needs approval) | Paid | Off by design |
| [Marketing](https://www.getjobber.com/features/marketing-tools/) ([reviews](https://www.getjobber.com/features/attract-new-customers/#reviews), [email campaigns](https://www.getjobber.com/features/get-repeat-business/#email-campaigns), [referrals](https://www.getjobber.com/features/get-repeat-business/#referrals)) | Review requests by email or text (once per 90 days, editable message, history); email/text campaigns to filtered audiences (inactive, recent, spend, jobs, lead source) with seasonal starters, recipient preview, confirmed send, batching, stop button and 30-day response tracking; email marketing consent with source + history, unsubscribe page and one-click unsubscribe; referral tracking and top-referrer report | Implemented, unverified | ✅ | ✅ | ✅ | Gmail (email), Twilio + A2P (text) | Free / Twilio per text | Consent starts as "Not asked" for everyone — campaigns reach only clients you mark as agreed; no referral rewards automation; no open/click tracking |

## Automation

| Jobber feature | Jobfather equivalent | Status | Back | Front | Tests | Depends on | Cost | Limitations |
|---|---|---|---|---|---|---|---|---|
| Automated follow-ups ([quotes](https://www.getjobber.com/features/quotes/#section_automated-quote-follow-ups), [invoices](https://www.getjobber.com/features/field-service-invoicing-software/#section_automated-invoice-follow-ups)) and workflows | Automation engine: 24 triggers (records + time-based sweeps), conditions, delays, business hours, owner approval, test mode, run history with step log, retries, duplicate protection; actions: notify, task, escalate, email, text, create job/invoice, send invoice, status, assign, review request, QuickBooks sync; default workflows A–J (off by default) | Tested & working | ✅ | ✅ | ✅ | Gmail for emails, Twilio for texts | Free | No "employee running late" or "payment failed" triggers yet (no data source); emails need the Gmail connection |
| Tasks | Task list from automations and manual to-dos; crew see their own | Tested & working | ✅ | ✅ | ✅ | — | Free | No recurring tasks |

## Insight, platform and security

| Jobber feature | Jobfather equivalent | Status | Back | Front | Tests | Depends on | Cost | Limitations |
|---|---|---|---|---|---|---|---|---|
| [Dashboard](https://www.getjobber.com/features/dashboard/) | Home command center: revenue invoiced vs collected (today/week/month/year with comparisons), monthly goal + projection, outstanding/overdue, quote acceptance, average job, lead conversion, completion rate, gross profit (flagged incomplete), Action required list, daily briefing, team today, recent activity; sections can be hidden | Tested & working | ✅ | ✅ | ✅ | — | Free | Customization is saved per device; briefing isn't emailed yet |
| [Reporting](https://www.getjobber.com/features/field-service-reporting/) | 14 reports: revenue vs cash, job profitability, sales by service / client / employee, lead sources, quote & request conversion, A/R aging, payments & estimated card fees, expenses, labor & utilization, retention & lifetime value, recurring revenue; date presets, custom ranges, CSV export; phone usage report | Tested & working | ✅ | ✅ | ✅ | — | Free | No saved or emailed reports yet; net profit needs QuickBooks (overhead isn't tracked here); sales tax report waits for tax support |
| Universal search | Top-bar search across clients, properties, requests, quotes (by number), jobs, invoices, payments (incl. check reference), team, conversations and texts, checklists, products & services; keyboard navigation; crew only find their own jobs | Tested & working | ✅ | ✅ | ✅ | — | Free | |
| Quote & invoice numbering | Sequential numbers, starting number adjustable (e.g. continue from Jobber), sent to QuickBooks as the document number | Tested & working | ✅ | ✅ | ✅ | — | Free | No prefixes |
| Settings | “All settings” index; company profile and terms, service name and service areas (out-of-area requests flagged), numbering, client hub, team roles and labor rates, custom fields, checklists, templates, per-person notification choices, integrations, security, backup, activity log | Tested & working | ✅ | ✅ | ✅ | — | Free | Sales tax settings not built yet |
| Usage & health monitoring (exceeds Jobber) | Free-tier usage (database size, files, emails), monthly service costs (Twilio, Stripe fees, AI), background task health with failure warnings, error log, data retention controls | Tested & working | ✅ | ✅ | ✅ | — | Free | Worker request/CPU counts are in the Cloudflare dashboard only |
| Branding | Logo upload and brand color on the client hub, quotes, invoices, emails and payment pages | Tested & working | ✅ | ✅ | ✅ | — | Free | |
| Feature access & industries (exceeds Jobber) | Turn modules on/off (enforced on the server), industry presets; prepared for multiple companies (docs/MULTI-TENANT.md) | Tested & working | ✅ | ✅ | ✅ | — | Free | Multi-company hosting not built; billing off |
| Email in Communications | Client email replies read from your Gmail (opt-in), shown in Communications and on the client page, answered in the same thread; non-client mail never stored | Tested & working | ✅ | ✅ | ✅ | Google (free) | Free | Restricted Google scope: use an Internal Workspace app, or reconnect weekly on personal Gmail |
| Two-step sign-in | Authenticator app codes, recovery codes, owner reset | Tested & working | ✅ | ✅ | ✅ | — | Free | |
| Backups & restore | Owner JSON export (no secrets) + D1 Time Travel (7 days on free plan) + tested restore into a new database (scripts/restore-from-export.mjs) | Tested & working | ✅ | ✅ | ✅ | — | Free | Photos/logos not in backup files; see docs/BACKUPS.md |
| Installable mobile app (PWA) | Home-screen app with offline shell, bottom tab bar on phones, offline/weak-signal banner, push alerts | Tested & working | ✅ | ✅ | ✅ | — | Free | Data isn't edited offline (changes need a connection) |
