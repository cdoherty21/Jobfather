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
| **QuickBooks Online** | Copies clients, sent invoices and all payments into QuickBooks every 30 minutes | A free Intuit developer app (about 10 minutes; steps shown on screen), then **Connect to QuickBooks**, then pick the product/service for invoices |
| **Google Calendar** | Scheduled jobs show in Google Calendar (view only) | Copy the private link → Google Calendar → Other calendars → + → From URL |
| **Grasshopper** | Tap any phone number to call | Nothing. Grasshopper has no public API, so calls are not logged automatically |
| **Thumbtack** | Not available | Thumbtack only gives API access to approved partners. Enter Thumbtack leads with **Create → Request** |

## 3. Everyday flow
**Request → Quote** (add line items) **→ Mark sent → Mark approved → Convert to job → Schedule → Start → Complete → Create invoice → Mark sent → Copy payment link** (send it to the client) or **Record payment** (cash/check).

## Good to know
- **Card payments:** recorded automatically. Refunds are done in Stripe and are not yet reflected here.
- **Voiding a synced invoice:** if an invoice was already copied to QuickBooks, void it in QuickBooks too.
- **Sync problems:** QuickBooks errors (e.g. a duplicate invoice number) appear on the QuickBooks card under **Needs attention** and on the invoice itself.
- **Activity log:** owners can see sign-ins and settings changes under **Settings → Activity**.
