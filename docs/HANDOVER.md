# Jobfather: getting started (for the Garbage Gladiators team)

**App link:** https://jobfather.doherty-connor30.workers.dev

## 1. Sign in
- Use the username and temporary password you were given.
- Change your password under **Settings → Account** (avatar, top right).
- Forgot your password? An owner can reset it under **Settings → Team**.

## Put Jobfather on your phone's Home Screen
**iPhone:** open the app link in **Safari**, sign in, tap **Share → Add to Home Screen → Add**. It then opens full-screen like a regular app, with the Jobfather icon.
**Android:** open the link in **Chrome**, then **⋮ → Add to Home screen** (or **Install app**).
After a big update, if the icon or name looks out of date, delete the Home Screen icon and add it again (iOS saves the icon at the moment you add it).

## 2. Connect the business apps (Settings → Integrations)
Every card shows step-by-step instructions on screen.

| App | What it does | What you need |
|---|---|---|
| **Stripe** | **Copy payment link** on a sent invoice creates a Stripe link (buy.stripe.com) for the balance due; when the client pays, the invoice is marked paid automatically. Upload the Garbage Gladiators logo in Stripe → Settings → Branding | Stripe login → Developers → API keys → copy the **Secret key** (sk_live_…) and paste it in |
| **QuickBooks Online** | Two-way client sync, plus sent invoices, payments and job expenses pushed to QuickBooks every 10 minutes. On first connect, all existing records are caught up and QuickBooks clients are imported (matched by name, so no duplicates). After that, edits follow automatically and voided invoices are voided in QuickBooks too | A free Intuit developer app (about 10 minutes; steps shown on screen), then **Connect to QuickBooks**. Then choose the invoice product/service, the account expenses are paid from, and a default expense account (optionally one per category) |
| **Google Calendar** | Every job with a date is added to your Google Calendar as soon as it's saved (timed or all-day), and moved, renamed or removed when it changes in Jobfather. Make changes in Jobfather, not in Google. A read-only subscribe link for Apple Calendar or Outlook is still under the card | A free Google Cloud OAuth client (about 10 minutes; steps shown on screen), then **Connect Google Calendar**. Optionally pick a separate "Jobs" calendar by its Calendar ID |
| **Business phone (Twilio)** | Calls, texts, voicemail and automated customer texts in **Communications**; replaces Grasshopper | Setup wizard in **Settings → Phone** (Twilio Account SID + Auth Token, pick a number, texting registration). Guide: docs/PHONE-SETUP.md. Moving the Grasshopper number: docs/PHONE-MIGRATION.md |
| **Thumbtack** | Not available | Thumbtack only gives API access to approved partners. Enter Thumbtack leads with **Create → Request** |

## Website quote requests
Submissions from the **Get A Quote** form on garbagegladiators.org land in **Requests** automatically, marked **Website**, with photos and details. Setup and troubleshooting: docs/WEBSITE-FORM.md. Phone, text and Thumbtack leads are entered with **New request**.

## 3. Sending quotes and invoices to customers
**Quotes (recommended):** open the quote and click **Send to client**. The client gets a private link by text and/or email where they pick add-ons, sign to approve, pay any deposit or ask for changes. The bell (top right) tells you when they respond. Full guide: `docs/CUSTOMER-HUB.md`.

**Two-step sign-in:** owners should turn it on under **Settings → Account** (uses an authenticator app on your phone). Keep the recovery codes somewhere safe.

**Team & timesheets:** add people under **Settings → Team** and choose their access:
- **Crew:** sees only the jobs they're assigned to (address, directions, client phone, work list; never prices) and their own timesheet.
- **Office:** everything except managing the team and pay rates.
- **Owner:** everything.
To assign people, open a job and use **Crew → Assign crew**; they get a notification. Everyone clocks in and out under **Timesheets** or on the job. Owners and office staff approve the week and click **Export CSV** for payroll. Set hourly rates (Settings → Team → Edit) to see labor cost on each job.

**Email & marketing:** on a client's page, **Contact & marketing** has **Email** (sent from your Gmail, saved in their Emails list), **Ask for review** and **Edit** (how they like to be contacted, whether they agreed to marketing emails — say how they agreed — and who referred them). The **Marketing** page has campaigns (pick who gets it, preview the exact list, then send), review requests for recent jobs and your top referrers. Marketing only reaches clients marked as agreed; every email has an unsubscribe link.

**Home & Reports:** Home shows money invoiced vs collected, your monthly goal (owners set it there), the key numbers, an **Action required** list and a short daily briefing — all from your real data; use **Customize** to hide sections. **Reports** has 14 reports with date ranges and **Export CSV**. Profit only counts jobs where costs were recorded; log dump fees and hours to make it accurate.

**Products & services (left menu):** your price list. Add each service with its price and your cost (labor, dump fees) and Jobfather shows the margin. Mark extras like mattress or appliance fees as add-ons and they come into quotes as optional. Packages add several items at once. On a draft quote or invoice, click **From catalog**. **Settings → Custom fields** lets you add your own fields to clients, jobs, quotes or invoices (for example "How they found us" or a gate code the crew can see).

**Automations (left menu → Automations):** ready-made workflows A–J (new lead follow-up, quote reminders, approved quote → job, appointment emails, invoice on completion, receipts, overdue reminders, missed-call tasks, timesheet approvals, recurring billing). Each is **off** until you switch it on. Tip: open one, tick **Test mode**, switch it on, and check the **History** tab — it shows exactly what it would have done without sending anything. Ones marked **Asks first** wait for your OK under **Needs approval**. Follow-ups they create show up under **Tasks**.

**Invoices:** when a job is done, open it and click **Create invoice** (or use **Invoices → Invoice completed jobs** to do several at once). The quote's items are copied in; add or change lines while it's a draft, then click **Send to client**. The client gets a link to view and pay by card, with an optional tip. You get a notification when they view or pay. Set when payment is due under **Settings → Company → Payment due**. Overdue invoices are marked in red. Refunds are done in Stripe and show up here automatically.

**Checklists & photos:** under **Settings → Checklists**, click **Add our junk-removal checklist** (walkthrough, hazards, load size, before/after photos, clean-up, sign-off) and edit it to fit how you work. Tick "Must be finished before a job can be marked complete" to make sure it's always done. On every job (and in the crew app) use **Photos → Before / After** to take pictures; they're shrunk automatically.

**Backups:** owners can download everything under **Settings → Activity → Download backup**. Do this once a month.

**Printing:** on any quote or invoice, click **Print / PDF**, then choose **Save as PDF** and attach the file to your email or text. These documents carry only the Garbage Gladiators logo and the details from **Settings → Company** (phone, email, website, terms). Customers never see Jobfather.

**New client while creating a job, quote or request:** in the Client list choose **+ Add new client**. You get the same fields as the Clients page; the address becomes the job's property.

**Schedule page:**
- **Week:** drag a job onto another day to move it (an Undo button appears). Drag jobs from the **Unscheduled** list onto a day to book them. Use the Everyone menu to see one person's jobs.
- **Day & route:** shows the day's stops on a map in a suggested driving order, starting and ending at the shop. **Open route in Google Maps** gives turn-by-turn directions. Add the business address under Settings → Company first.
- **Recurring work** (regular commercial pickups): open the job → **Make recurring**. Visits are added about 8 weeks ahead automatically. **Stop repeating** cancels the upcoming ones.

**Scheduling:** set a start and end date with times, or tick **All day** (like Google Calendar). Moving the start moves the end with it. On the Schedule page, the **+** on each day starts a new job on that day.

**Junk removal tools:** first set your dump fees, wages, margins and trucks under **Settings → Junk removal**. Click **Add common items list** for typical weights, then adjust them to match your dump tickets.
- **Job costing:** add what's going (e.g. 2 sofas and a fridge) or the loose volume, plus crew, hours, truck and miles. You get the recommended price, the minimum profitable price, the number of loads and the full cost breakdown. Once you have finished jobs, it also shows what similar jobs actually went for. **Create quote from this estimate** turns it into a quote and keeps the estimate on it.
- **On the job:** choose the truck and update the inventory (dump, donate, recycle). Add the dump fee as a cost with the ticket weight, then **Add photo** of the ticket. Crew can do this from their phones. **Estimated vs actual** shows how close the estimate was.
- **Reports → Estimate accuracy** and **Truck & trailer profitability**.
- Don't need it? Untick it in Settings → Junk removal. Nothing is deleted.

## 4. Everyday flow
New client (type the address and pick it from the list; job notes become a request) → **Request → Quote** (add line items) **→ Mark sent → Mark approved → Convert to job → Schedule → Start → Complete → Create invoice → Mark sent → Copy payment link** (send it to the client) or **Record payment** (cash/check).

## New in Phase 12
- **Search anything:** the search box at the top (press **/**) finds clients, addresses, requests, quotes and
  invoices by number, jobs, payments (check numbers too), team members, texts, checklists and price-list items.
  Use ↑/↓ and Enter.
- **Quote and invoice numbers** count up from 1001. To carry on from your Jobber numbers, set the next number in
  Settings → Company → Quote & invoice numbers.
- **Service area:** list your towns or ZIP codes in Settings → Company. Requests from anywhere else show a warning.
- **My notifications:** each person can choose what appears under the bell (Settings → Account).
- **Usage & health** (Settings): how close you are to the free limits, what you're spending on Twilio and Stripe
  fees, whether background tasks (syncs, reminders, automations) are running, and an error log. Old log data is
  cleaned up daily. Clients, jobs and money records are never deleted.
- **Features** (Settings, owner): turn off parts you don't use. Nothing is deleted.
- **Branding** (Settings → Company): upload a logo and pick a color for what customers see.

## Email replies (optional)
Communications → Email → **Turn on email replies**. Google asks to let Jobfather read your email. Only replies from your clients are kept; everything else stays in Gmail. Replies appear within about 10 minutes, and you answer from Jobfather in the same Gmail conversation. Use the same address for Settings → Company → Email as your connected Gmail. If your Google account is Google Workspace (garbagegladiators.org mail), set the Google Cloud OAuth app's user type to **Internal**, so Google doesn't sign you out every 7 days.

## New in the big upgrade — things to switch on yourself
Everything below is built and tested but **off until you turn it on**, so nothing reaches customers by surprise.
1. **Sales tax** — Settings → Company → Sales tax: turn on, enter your combined rate (ask your accountant), and the QuickBooks tax code if you use one. Mark tax-exempt clients on their client page.
2. **Online booking** — Settings → Company → Online booking: add the services clients may book. Use “Estimate visit first” for anything you need to see before pricing. Check your business hours in Settings → Phone first.
3. **Automations** — Settings → Automations. Turn each one on in **test mode** first (the History tab shows what it would have done), then turn test mode off. New ones: repeat-customer check-ins (a task for you, nothing sent), vehicle maintenance reminders (fill in “next due” when you log service in Business → Fleet), and the **daily briefing** / **weekly summary** emails to the email in Settings → Company.
4. **Phone alerts** — on each phone: add Jobfather to the Home Screen, open it from there, Settings → Account → **Turn on alerts**, then **Send a test alert**. Free.
5. **Clock-in location** — each crew member decides for themselves in Settings → Account. Only taken at the moment of clock in/out.
6. **Gmail replies, Twilio texting/calls, Stripe, QuickBooks** — as described above and in docs/PHONE-SETUP.md. The AI receptionist stays off.

## Quote requests by email (instead of the website code snippet)
Your website's quote form already emails every request, with photos, to your Gmail. Jobfather can read those emails:
1. Settings → Integrations → **Quote requests by email** → **Connect Gmail inbox** (if not done already).
2. **Show recent emails**, find one of the quote form emails, tap **Use this one** and check the preview (name, phone, email, town, description, photos).
3. Tick **Create requests from these emails automatically** and **Save**. New form emails become requests within about 10 minutes, with a notification. Older ones can be pulled in with **Import**.
4. Once it works, ask your website person to remove the Jobfather code snippet (Code Snippets plugin). The form and its email keep working. If both are on for a while, each request is still only created once.

The customer's photos show on the request. When you click **Convert to quote**, they carry over to the quote, and then to the job (crew see them on their phones). Without Drive storage, the photos stay in the email and on the website, so don't delete those emails. With Drive storage on, a copy is kept in Drive.

## Google Drive storage for photos
Settings → Integrations → **Google Drive storage**. First enable the free "Google Drive API" in the same Google Cloud project, then click **Connect Google Drive** and **Save photos in Google Drive**. New job photos, dump-ticket pictures and customer request photos go into a "Jobfather" folder in your Drive, with one folder per job. **Move existing photos to Drive** empties them out of Jobfather's database. Jobfather can only see files it created. Don't rename or delete files in that folder. If Drive is unreachable, a photo is kept in Jobfather and can be moved later.

## What costs money (nothing new was purchased)
- **Free:** Cloudflare (free plan), phone alerts, maps (OpenStreetMap), online booking, automations, emails through your Gmail.
- **Only if you use them:** Stripe card fees per payment; Twilio per text/minute plus a phone number once you set it up. Usage & health (Settings) shows both.
- **Not done because it would cost money or needs your OK:** Tap to Pay on a phone (needs a native app and Stripe Terminal — use the “Collect on site” QR code instead), live-traffic routing, AI photo estimates, the AI receptionist, paid Google review for permanent Gmail-reading access with a personal Gmail.

## Team accounts
- **Sign in with email** (usernames still work). Owners: everything. Office: everything except team and pay. Crew: their own jobs and time.
- **New employees** tap **Create an account** on the sign-in page, then enter their name, email and a password. They can't sign in until an owner approves them: **Settings → Team → Waiting for approval → Approve as crew** (or office). Owners get a notification for each sign-up.
- **Forgot password?** on the sign-in page emails a link to choose a new password. It works once and expires in 1 hour. The emails go out from the connected Gmail, so the Gmail API must be switched on (see Quote requests by email). If email isn't working, owners are notified and can help from **Settings → Team → Reset password**: email a link, copy a link to text them, or set a temporary password.
- **Adding someone yourself:** Settings → Team → **Add team member** with their email. They get a "set your password" link, valid for 7 days. If email can't be sent, you get the link to copy.

## Job price and the invoice
The price on a job (without a quote) is what the job's invoice charges, with sales tax added if it's on. Changing the price on the job page updates a **draft** invoice straight away. A **sent** invoice isn't changed, since the client already has it; change that one on the invoice itself. The same goes for an invoice whose line items you edited by hand.

## Billing and site addresses
- **New client:** one **Billing & Site Address** section (street, apt/suite/unit, city, state, ZIP; start typing the street to pick a suggestion). If the work happens somewhere else, tick **Site address is different from billing address** and fill in both.
- **No separate billing address?** It defaults to the site address. The first site added to a client without a billing address becomes their billing address too. After that the two are independent: changing one never changes the other.
- **Client page:** **Contact information** shows the name, phone, email and billing address. The **Properties** card lists every site address; a client can have several. **Edit** on the client changes only the billing address, and **Edit** on a property changes only that site.
- **Jobs and quotes:** pick the **Service location** (if a client has only one site, it's picked for you). Jobs, the schedule, crew phones, Google Calendar, directions, maps and dispatch use the site address.
- **Invoices and quotes:** these show the billing address under "Bill to". When the work site is different, they also show a separate **Service location**. Older clients without a billing address show the site as before.
- **Leads:** someone who only sent a website or email request is a **lead** (Clients → **Leads** tab). They become a client when you make a quote or job for them. Leads are never sent to QuickBooks.

## Importing your QuickBooks customers
When QuickBooks is connected, its customers come in on the first sync:
- the QuickBooks **billing** address becomes the client's billing address;
- the **shipping** address, if there is one, becomes a site. If there's no shipping address, the billing address is also used as the site (never a PO box).
- Existing Jobfather clients are matched by name, or by email when it's unique, so nobody is duplicated. Their Jobfather billing address is kept, and a matching site isn't added twice.
- An address changed later in QuickBooks updates the billing address on the same client.

Only billing addresses are sent to QuickBooks; site addresses never are.

## Good to know
- **Card payments:** recorded automatically. Owners can refund from the invoice's Payments card; the refund goes through Stripe and is recorded here.
- **Sync problems:** QuickBooks errors (e.g. a duplicate invoice number) appear on the QuickBooks card under **Needs attention**. Fix the cause, then click **Retry failed items**. Editing the record also retries it.
- **Which side wins:** a change made in Jobfather that hasn't synced yet wins over a change to the same client in QuickBooks.
- **Not synced back from QuickBooks:** invoices, payments and expenses entered directly in QuickBooks do not appear in Jobfather.
- **Activity log:** owners can see sign-ins and settings changes under **Settings → Activity**.
