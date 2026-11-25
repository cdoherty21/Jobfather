# Jobfather
Private operations software for Garbage Gladiators (junk removal only).

Development preview only. No real customer or financial data. No live payments, employee access, customer portal or accounting sync yet.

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

See ROADMAP.md for outstanding feature parity. Do not commit secrets or enable paid services without approval.
