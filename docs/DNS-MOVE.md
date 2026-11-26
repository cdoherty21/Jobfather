# Moving garbagegladiators.org DNS to Cloudflare (for pay.garbagegladiators.org)

Snapshot of the current public DNS (taken 2026-11-26). Registrar: GoDaddy. DNS and website: Liquid Web. Email: Google Workspace.
All of these must exist in Cloudflare before switching nameservers.

| Type | Name | Value | Purpose |
|---|---|---|---|
| A | @ | 209.188.91.156 | Website (Liquid Web) |
| CNAME | www | garbagegladiators.org | Website |
| MX 1 | @ | ASPMX.L.GOOGLE.COM | Email |
| MX 5 | @ | ALT1.ASPMX.L.GOOGLE.COM | Email |
| MX 5 | @ | ALT2.ASPMX.L.GOOGLE.COM | Email |
| MX 10 | @ | ALT3.ASPMX.L.GOOGLE.COM | Email |
| MX 10 | @ | ALT4.ASPMX.L.GOOGLE.COM | Email |
| TXT | @ | v=spf1 include:_spf.google.com ~all | Email (SPF) |
| TXT | google._domainkey | v=DKIM1; k=rsa; p=MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAy4pzZbaGwSGLenziuGzHAkgV6/+n8NXCHFlBkwNhdNyhvAe7kfD2TLOR+qjF970N1hOwyd4uq608OT64G0AXuRnr0PRUYxnNUBFbuga0SzAwxPPDjKnyLNwaS5tknbsJWYUn5wIo8JSQd0oh0A86MJehmcEREf2KZCxHZ7R6gJXmCQ5C1HACroehqfIlXwtxBBkJrbOO8qFCAB/E2r/x4SoJ7Mdr+dNAw7XM27lsfIiw16G+9dQjrthpf5DB/dIWuYzp6Q28wsuWxCrFAPZ/7vhluQoUYCwN60vzgF9CCqfvTfuh6dha8wxCuHibbXMXkJBlx1Mn2DfSkDLS0cFTIwIDAQAB | Email (DKIM) |
| TXT | _dmarc | v=DMARC1; p=none; rua=mailto:416526ed@mxtoolbox.dmarc-report.com; ruf=mailto:416526ed@forensics.dmarc-report.com; fo=1; adkim=s; aspf=s | Email (DMARC) |

Liquid Web may also hold records that can't be discovered from outside (e.g. other subdomains). Compare with the zone in Liquid Web before switching.

## Steps
1. Cloudflare → **Add a domain** → `garbagegladiators.org` → Free plan. Review the imported records against the table above and add anything missing. Set the A and www records to **DNS only** (grey cloud) so the website behaves exactly as before.
2. GoDaddy → the domain → **Nameservers → Change → "I'll use my own"** → enter the two nameservers Cloudflare shows. (If GoDaddy refuses, turn off Domain Lock first, then turn it back on.)
3. Wait until Cloudflare shows the domain as **Active** (minutes to a few hours).
4. Worker `jobfather` → **Settings → Domains & Routes → Add → Custom domain** → `pay.garbagegladiators.org`.
5. Set `CUSTOMER_URL = "https://pay.garbagegladiators.org"` and redeploy.
