# Backups and restores

Jobfather keeps its data in a Cloudflare D1 database. There are two layers of protection.

## 1. Automatic restore points (Cloudflare D1 Time Travel)
- Included free. On the Workers Free plan D1 keeps every change for the last **7 days** (30 days on Workers Paid) and can restore the database to any minute in that window. Because the window is short, the monthly backup file below matters.
- Use it only for real emergencies, such as mass accidental deletion. A restore rewinds **everything** to that moment, including payments and messages recorded since.
- To restore, use the Cloudflare dashboard → Workers & Pages → D1 → `jobfather` → Time Travel, or run the command line:
  ```
  npx wrangler d1 time-travel info jobfather --timestamp "2026-11-20T15:00:00Z"
  npx wrangler d1 time-travel restore jobfather --timestamp "2026-11-20T15:00:00Z"
  ```
  The `restore` command prints a bookmark that undoes the restore if you need to.

## 2. Downloadable backup file (Settings → Activity → Download backup)
- Owners only. Downloads one JSON file with every client, property, request, quote, line item, job, invoice, payment, expense, conversation, message, call log, automation setting and the activity log.
- It **never** contains passwords, two-step secrets, sign-in sessions, integration keys (Stripe, QuickBooks, Google, Twilio) or stored media.
- Each download is recorded in the activity log.
- Suggested habit: download one at the start of each month and keep it with your business records. The file contains customer contact details, so store it privately.

## 3. Restoring from a backup file (tested)
Use this when Time Travel's 7-day window has passed, or to check that a backup is good. It builds a **new**
database; your live one isn't touched until you decide to switch.
```
node scripts/restore-from-export.mjs jobfather-export-2026-11-28.json > restore.sql
npx wrangler d1 create jobfather-restore
npx wrangler d1 migrations apply jobfather-restore --remote
npx wrangler d1 execute jobfather-restore --remote --file restore.sql
```
- Every client, property, request, quote, job, invoice, payment, expense, message, setting for company details,
  and the quote/invoice numbering come back exactly. Automated tests (`test/restore.test.js`) check this row by row.
- Automations don't fire during a restore, and invoice lines aren't duplicated: database triggers are paused while
  rows load, then put back.
- Not in backups by design: passwords, two-step secrets, integration keys and photo/ticket/logo files. After
  restoring, the **owner** signs in with their usual username and the `DEV_PASSWORD` secret, then sets a new
  password. Team members get a reset from Settings → Team. Reconnect Stripe, QuickBooks, Google and Twilio.
- To make the restored database the live one, point `database_id` in `wrangler.toml` at it and deploy. Do this only
  after checking it.

## What is not backed up here
- Files and history held by other services stay there: Stripe payments, QuickBooks books, Google Calendar and Twilio recordings. QuickBooks remains the accounting system of record.
