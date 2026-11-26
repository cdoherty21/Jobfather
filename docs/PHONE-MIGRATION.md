# Moving the business number from Grasshopper to Twilio

**Ground rules:**
- Nothing in this list happens automatically. Jobfather never buys numbers, never starts a port and never cancels Grasshopper.
- Each of those is a step you take yourself, when you decide.
- You can track progress in **Settings → Phone → Grasshopper move**.
- Keep Grasshopper fully active until the very last step.

## Checklist

### 1. Twilio account ready
- Account created and **upgraded from trial**.
- Geo permissions limited to US and Canada, for both voice and messaging.
- Billing set the way you want. For a hard cap, use a prepaid balance with auto-recharge off.

### 2. Temporary number
- Buy a local Twilio number with Voice + SMS, about $1.15/month (Console → Phone Numbers → Buy a number).
- In Jobfather: Settings → Phone → Setup → step 2 → choose it.

### 3. Business texting registration
- Register the A2P 10DLC brand and campaign, and add the temporary number to the campaign's Messaging Service.
- Wait for approval, then **Check status** in Setup step 3. This can take days to weeks, so start early.
- When the ported number arrives, you add it to the **same** Messaging Service, so it's covered by the same registration.

### 4. Test everything on the temporary number
- Incoming call rings browsers and cells. No answer → voicemail. Voicemail shows in Communications.
- After-hours greeting plays outside business hours.
- Browser outbound call shows the business number. "Call my cell first" works.
- Text in and out, a picture message in, and STOP / START.
- Turn on one or two automations (missed-call text, appointment confirmation) and confirm they send.

### 5. Gather Grasshopper account information
Get these from the Grasshopper portal, or by calling Grasshopper support:
- the account holder's name, exactly as on the account
- the service/billing address on the account
- the account number
- the **port-out PIN or passcode** (Grasshopper may need to issue one)
- a recent bill (PDF), which Twilio may ask for
- the exact number(s) to move

### 6. Check portability
- Twilio Console → Phone Numbers → **Port & Host → Port a number** → enter the number. Twilio confirms whether it can be ported.

### 7. Port request — only when you approve
- Submit the port in Twilio with the details from step 5 and sign the Letter of Authorization (LOA).
- Porting is free with Twilio and usually takes 1–4 weeks. Twilio shows the firm date (FOC date) once Grasshopper accepts.
- Grasshopper keeps working until the port completes. Calls switch over on the port date.
- Choose a port date and time when the phone is quiet.

### 8. Export Grasshopper history (before cancelling)
- Download voicemails you want to keep (Grasshopper web app → Voicemail → download).
- Export call logs and text history where Grasshopper offers it (Grasshopper app/portal → reports or exports).
- Save contacts if you stored any in Grasshopper.
- Grasshopper has no API, so this history **can't be imported into Jobfather automatically**. Keep the exports for your records.

### 9. Port completes
- The number appears under Twilio → Phone Numbers → Active numbers.
- Add it to the A2P campaign's Messaging Service, with "Defer to sender's webhook" for incoming messages.

### 10. Switch Jobfather to the ported number
- Settings → Phone → Setup → step 2 → choose the ported number → **Switch to this number**. Webhooks are configured automatically; no code change or redeploy is needed.
- Click **Check status** in step 3.
- Repeat the step-4 tests on the real number.

### 11. Cancel Grasshopper — only when you approve
- Only after the ported number has worked in Jobfather for a few days.
- Confirm the exports from step 8 are saved, then cancel Grasshopper.
- Cancelling **before** the port completes can lose the number permanently.
- Afterwards you can release the temporary Twilio number to stop its monthly fee: Phone Numbers → the number → Release.
