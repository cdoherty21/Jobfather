# Website quote form → Requests

Quote requests submitted on **garbagegladiators.org → Contact Us** (Gravity Forms) appear in the **Requests** tab as **New**, with:
- the description
- the town
- photo links
- how they found us
- text-message consent

The client is matched by email or phone, or created. The normal email notification keeps arriving as well.

## One-time setup (website person, ~5 minutes)
1. In the app: **Settings → Integrations → Website quote form → Copy**. The snippet already contains the private key, so share it privately.
2. Send it to whoever manages the website with this message:

> Hi! We'd like our Contact Us quote form to also send each submission to our office scheduling system. Could you add the attached PHP snippet with the free **Code Snippets** plugin (Run everywhere → Activate)? It hooks into Gravity Forms after submission and posts the entry to our system. It doesn't change how the site looks, how fast it loads, or the email notifications. If the quote form isn't Gravity Forms form ID 1, please change the `1` in `gform_after_submission_1`. Thanks!

3. Submit a test on the Contact Us page. It should show up in **Requests** within seconds, and the settings card turns green ("Receiving").

## Good to know
- Re-sent submissions are ignored, so there are no duplicate requests.
- **Create a new key** in settings stops the old snippet from working; send the updated snippet if you do this.
- If the app is ever unreachable, the website still works and the email still arrives; the site logs the failure.
