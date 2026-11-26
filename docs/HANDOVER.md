# Jobfather: getting started (for the Garbage Gladiators team)

**App link:** https://jobfather.doherty-connor30.workers.dev

## 1. Sign in
- Use the username and temporary password you were given.
- Change your password under **Settings → Account** (avatar, top right).
- Forgot your password? An owner can reset it under **Settings → Team**.

## 2. Connect the business apps (Settings → Integrations)
Every card shows step-by-step instructions on screen.

| App | What it does | What you need |
|---|---|---|
| **Stripe** | **Copy payment link** on a sent invoice creates a Stripe link (buy.stripe.com) for the balance due; when the client pays, the invoice is marked paid automatically. Upload the Garbage Gladiators logo in Stripe → Settings → Branding | Stripe login → Developers → API keys → copy the **Secret key** (sk_live_…) and paste it in |
| **QuickBooks Online** | Two-way client sync, plus sent invoices, payments and job expenses pushed to QuickBooks every 10 minutes. On first connect, all existing records are caught up and QuickBooks clients are imported (matched by name, so no duplicates). After that, edits follow automatically and voided invoices are voided in QuickBooks too | A free Intuit developer app (about 10 minutes; steps shown on screen), then **Connect to QuickBooks**. Then choose the invoice product/service, the account expenses are paid from, and a default expense account (optionally one per category) |
| **Google Calendar** | Scheduled jobs show in Google Calendar (view only) | Copy the private link → Google Calendar → Other calendars → + → From URL |
| **Grasshopper** | Tap any phone number to call | Nothing. Grasshopper has no public API, so calls are not logged automatically |
| **Thumbtack** | Not available | Thumbtack only gives API access to approved partners. Enter Thumbtack leads with **Create → Request** |

## 3. Sending quotes and invoices to customers
On any quote or invoice, click **Print / PDF**, then choose **Save as PDF** and attach the file to your email or text. These documents carry only the Garbage Gladiators logo and the details from **Settings → Company** (phone, email, website, terms). Customers never see Jobfather.

**Quick quote:** in **Job costing**, enter crew, hours and weight, click **Calculate price**, then **Create quote from this price**. Pick or type the client and the quote is ready to print.

## 4. Everyday flow
New client (type the address and pick it from the list; job notes become a request) → **Request → Quote** (add line items) **→ Mark sent → Mark approved → Convert to job → Schedule → Start → Complete → Create invoice → Mark sent → Copy payment link** (send it to the client) or **Record payment** (cash/check).

## Good to know
- **Card payments:** recorded automatically. Refunds are done in Stripe and are not yet reflected here.
- **Sync problems:** QuickBooks errors (e.g. a duplicate invoice number) appear on the QuickBooks card under **Needs attention**. Fix the cause, then click **Retry failed items**. Editing the record also retries it.
- **Which side wins:** a change made in Jobfather that hasn't synced yet wins over a change to the same client in QuickBooks.
- **Not synced back from QuickBooks:** invoices, payments and expenses entered directly in QuickBooks do not appear in Jobfather.
- **Activity log:** owners can see sign-ins and settings changes under **Settings → Activity**.
