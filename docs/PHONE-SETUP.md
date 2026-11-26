# Business phone & texting (Twilio) — setup guide

Jobfather runs the business phone line itself, using Twilio. That covers:
- calls in the browser and forwarding to employees' cells
- texts and picture messages
- voicemail, with optional transcription
- automated customer texts
- usage and cost tracking

Everything is configured in **Settings → Phone** (owners). Day-to-day use is on the **Communications** page.

## 1. What you need from Twilio
| Item | Where to find it | Where it goes in Jobfather |
|---|---|---|
| **Account SID** (starts with `AC`, 34 characters) | Twilio Console home page | Settings → Phone → Setup → step 1 |
| **Auth Token** (32 characters) | Twilio Console home page (click to reveal) | Same form. Stored encrypted; never shown again |
| **A phone number** with Voice + SMS | Console → Phone Numbers → Buy a number | Setup → step 2 (pick from the list) |
| **A2P 10DLC registration** (brand + campaign + Messaging Service containing the number) | Console → Messaging → Regulatory compliance → A2P 10DLC | Detected automatically: Setup → step 3 → *Check status* |

You don't need to create API keys, TwiML Apps or webhooks yourself. When you connect, Jobfather does these automatically:
- creates an API key (for browser calling)
- creates a TwiML App named "Jobfather browser calling"
- points the chosen number's call and text webhooks at Jobfather

It **never** buys numbers, starts number transfers or turns on paid add-ons.

## 2. Steps in Twilio (in order)
1. **Create the account.** Sign up at twilio.com, then **upgrade from trial** (Billing → Upgrade). Trial accounts can only reach verified numbers and play a trial message.
2. **Geo permissions** (toll-fraud protection): Console → Voice → Settings → Geo permissions. Leave only **United States** and **Canada** enabled. Do the same under Messaging → Settings → Geo permissions.
3. **Optional hard spending cap:** keep a modest prepaid balance and turn **auto-recharge off** (Billing). Jobfather's limits pause its own features, but only Twilio's balance truly caps spending.
4. **Buy a temporary local number** (585 area code, Voice + SMS, about $1.15/month). Use it for all testing until the Grasshopper number is ported.
5. **Connect Jobfather:** Settings → Phone → Setup → enter the Account SID and Auth Token → **Connect Twilio**.
6. **Pick the number** in step 2. Its webhooks are configured automatically; the URLs are listed under "Webhook addresses" for reference.
7. **Register for business texting (A2P 10DLC).** US carriers block unregistered business texts, so **Jobfather sends no texts until this shows Approved.**
   - Register the brand: Sole Proprietor or Low-Volume Standard.
   - Create a campaign with use case "Customer Care" or "Mixed". Sample messages: appointment reminders, quotes, invoices and replies.
   - Opt-in description: the website's texting consent text.
   - Add the number to the campaign's **Messaging Service**.
   - When Twilio approves it, click **Check status**.
8. **Test** in Setup step 4:
   - browser calling (allow the microphone)
   - a test text
   - a test call (rings your cell first)

## 3. Webhook URLs (set automatically)
Replace `https://YOUR-APP` with the Jobfather address, e.g. `https://jobfather.doherty-connor30.workers.dev`.

| Purpose | URL | Set on |
|---|---|---|
| Incoming calls | `https://YOUR-APP/twilio/voice/incoming` | Phone number → Voice URL |
| Call fallback | `https://YOUR-APP/twilio/voice/fallback` | Phone number → Voice fallback |
| Call status | `https://YOUR-APP/twilio/voice/status` | Phone number → Status callback, and the TwiML App |
| Incoming texts | `https://YOUR-APP/twilio/sms/incoming` | Phone number → Messaging URL |
| Text fallback | `https://YOUR-APP/twilio/sms/fallback` | Phone number → Messaging fallback |
| Text delivery status | `https://YOUR-APP/twilio/sms/status` | Sent with each message |
| Browser calling | `https://YOUR-APP/twilio/voice/outbound` | TwiML App "Jobfather browser calling" → Voice URL |
| Spending alert | `https://YOUR-APP/twilio/usage-alert` | Usage trigger (created when you save an alert amount) |

**Messaging Service setting.** If the number is in a Messaging Service (required for A2P), open that service → Integration → Incoming messages and choose **"Defer to sender's webhook"**. This makes texts go to the number's Messaging URL above. If the service has its own webhook set instead, incoming texts won't reach Jobfather.

Every webhook is checked against Twilio's signature (`X-Twilio-Signature`), using the exact URL Twilio called. Requests with a bad signature are rejected, and repeated bad attempts are throttled.

## 4. How it works
- **Incoming call:**
  - During business hours, Jobfather plays the greeting, then rings everyone with phone access who has Jobfather open, plus their personal cells. Ringing is simultaneous or sequential.
  - If nobody answers, the caller reaches voicemail. After hours, they get the after-hours greeting and voicemail, or forwarding if you've set it.
  - Missed calls and voicemails appear in Communications, with an unread badge.
- **Calling out:**
  - From the browser, using the business caller ID.
  - Or **Call my cell first**: Jobfather rings the employee's own phone, then connects them to the customer from the business number. This works on any phone without keeping the browser open.
  - Customers never see an employee's personal number.
- **Phones and browsers:** a web app can't reliably ring in the background on phones, especially iPhone. For anyone who needs calls on the road, add their cell under Settings → Phone → **Employee access**.
- **Caller identification:**
  - Numbers are normalized (E.164) and matched against client phone numbers.
  - Unknown numbers become **Unknown caller** conversations. No client is created automatically, so you get no duplicates.
  - Adding a client with that number links the conversation automatically. You can also **Create client** or **Link to existing client** from the conversation.
  - If two clients share a number, it's flagged.
- **Consent:**
  - STOP, UNSUBSCRIBE, CANCEL, END and QUIT opt a number out immediately, and queued texts are cancelled. START opts it back in.
  - Service texts (appointments, invoices) are allowed for customers who gave you their number. You can require recorded consent instead in Texting rules.
  - Marketing texts (review requests, follow-ups) require recorded consent. The website form's texting checkbox counts.
  - Every consent change is logged.
- **Quiet hours:** automated texts wait until quiet hours end (default 8 pm–8 am, business time zone). Typed replies send immediately.
- **Automations:** there are 15, all **off** by default; turn them on under Settings → Phone → Automations. Each one has:
  - an editable template and timing
  - per-client opt-outs
  - a delivery log
  - duplicate protection (the same message can never queue twice)
- **Reliability:**
  - Webhook deliveries are recorded with an idempotency key, so duplicates are ignored.
  - Failed text and status events are retried every 10 minutes (up to 5 times).
  - If processing fails during a live call, the caller still reaches voicemail.
- **Recording and transcription:** both are optional and off by default, because they cost extra. Recording plays a disclosure to everyone on the call.
- **Retention:** recordings, voicemails, texts and logs are deleted after the periods you set. Recordings are deleted at Twilio too.
- **Permissions:**
  - **Owner:** everything, including settings.
  - **Manager:** calls, texts, recordings, automations, usage.
  - **Agent:** calls, texts and voicemail.
  - **None:** no access.

## 5. Estimated costs (Twilio list prices, US — check twilio.com/pricing)
| Item | Price |
|---|---|
| Local phone number | about $1.15 / month |
| A2P 10DLC | brand $4–$44 one-time; campaign vetting about $15 one-time; campaign $1.50–$10 / month |
| Incoming calls | about $0.0085 / min |
| Outgoing calls | about $0.014 / min ("call my cell first" uses two legs) |
| Browser calling | about $0.004 / min per browser leg |
| Texts | about $0.0083 per segment, plus carrier fees of about $0.003 |
| Picture messages | about $0.022, plus carrier fees |
| Recording (optional) | about $0.0025 / min, plus storage |
| Transcription (optional) | about $0.05 / min |
| Number porting | free |

**Example month** — 300 call minutes, 400 texts, no recording or transcription, after the one-time fees:
- phone number: $1.15
- campaign: about $2
- calls: about $3.50
- texts: about $4.50

Total: roughly **$11–13 a month**, compared with Grasshopper's $26–80+.

The Usage & costs page shows Jobfather's estimate next to the **actual** charges Twilio reports. Twilio's invoice is the source of truth.

## 6. Limitations
- Browser calling works while Jobfather is open. Phones (especially iPhone) can't ring a web app in the background, so use cell forwarding for those times.
- Outgoing picture messages: JPEG, PNG or GIF images up to 900 KB.
- Grasshopper history can't be imported (Grasshopper has no API). Export it manually; see PHONE-MIGRATION.md.
- The AI receptionist is prepared but **off**: no paid AI service is included. Enabling one requires your explicit approval and a provider integration.
- App-level spending limits can't stop Twilio from charging for usage.
