# Client hub, online quote approval and deposits

## What clients see
Each client can get a private web page with Garbage Gladiators branding. The Jobfather name never appears. On it they can:
- review a quote, tick optional add-ons and **approve it by typing their name** (electronic signature)
- decline a quote, or ask for changes
- pay the **deposit** (if you set one) and **invoices** by card through Stripe
- see upcoming appointments
- send a request for more work

Links are private and expire after **90 days**. To cancel every link a client has, open their page → Client hub → **Cancel all links**.

## Sending a quote
1. Open the quote and add line items. Mark any add-ons as **Optional**; the client decides whether to include them.
2. Optional: **Edit** the quote to set a **deposit** and a **message to the client**.
3. Click **Send to client** and choose how it goes out:
   - **Text:** goes from the business number. Needs the phone system set up and approved (Settings → Phone).
   - **Email:** goes from your Google account, so it shows in your Gmail Sent folder. Needs Google connected with email permission (below).
   - **Neither:** you get the link to send yourself.
   If a channel isn't available, Jobfather tells you why. It never pretends a message went out.
4. You get a notification (the bell, top right) when the client opens the quote, approves it, declines it, asks for changes or pays the deposit.

When a client approves:
- the quote becomes **Approved**
- the signature is saved: name, date and time, IP address, device, and a fingerprint of exactly what they approved
- a job is created, ready to schedule (you can turn this off in Settings → Company → Client hub)

If you set a deposit and Stripe is connected, the client goes straight to a secure Stripe page to pay it. Once Stripe confirms the payment, the deposit:
- shows on the quote
- is added to the invoice as a payment automatically when you invoice the job

**Client asked for changes?** Click **Revise**, update the quote and send it again. Earlier versions are kept under "Earlier versions" on the quote.

**Client agreed by phone or in person?** Use **Record response**.

## Turning on email sending (one time)
Email uses your existing Google Calendar connection. Jobfather can only *send* email; it cannot read your mail.
1. In Google Cloud (the same project you set up for the calendar), open **APIs & Services → Library → Gmail API** and click **Enable**.
2. In Jobfather: **Settings → Integrations → Google Calendar & Gmail → Reconnect Google**.
3. On Google's screen, allow **Send email on your behalf**.
4. The card then says "Email sending is on".

If your Google app is set to *External* and still in *Testing*, Google may show a warning screen. Click **Advanced → Go to Jobfather**. With Google Workspace you can set the app to *Internal* instead, which avoids this.

## Online booking and shared photos
- **Booking** is off until an owner turns it on in Settings → Company → Online booking. Add the services clients may book. "Book instantly" puts the job straight on the schedule; "Estimate visit first" books a visit to look and quote (use this for larger jobs). Open times come from your business hours (Settings → Phone → Calls & voicemail), minus times already full. You're notified of every booking and can reschedule or cancel it like any job.
- **Photos** stay private. On a job, "Share all with client" makes its photos appear in that client's hub; "Stop sharing" hides them again.

## Costs
- The client hub, signatures, notifications and email: free.
- Stripe card payments and deposits: Stripe's standard fees (2.9% + 30¢ per payment).
- Texting quotes: Twilio's per-text price (about 1¢).
