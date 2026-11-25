# Jobfather
Private operations software for Garbage Gladiators (junk removal only).

Cloudflare Workers/D1; optional R2 with budget controls. Stripe hosted checkout, QuickBooks Online OAuth, Grasshopper click-to-call. No paid upgrades without owner approval.

Development only: no real data or public deployment until authentication, authorization, backup restoration and integration tests pass. Never commit secrets. Store money as integer cents.

Run `npm install`, `npm test`, `npm run dev`. Apply local D1 migrations with `npm run db:local`. The initial worker exposes a health check only; business modules are not yet connected.

See ROADMAP.md for feature parity targets.
