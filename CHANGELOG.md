# Changelog

## 0.1.0 — 2026-12-19

- First release. Unofficial SDK for the SasPay API (`https://api.saspay.me/api/v1`), not affiliated with SasPay.
- `payments.softpay`, `payments.verify`, `payments.retry`, `payments.confirmOtp`.
- `checkout.create`, `checkout.status`, `checkout.cancel`.
- `payouts.initialize`, `payouts.verify`, `walletTransfers.create`.
- `countries.list`, `pricing.myRates`, read-only `webhooks.list` / `.subscriptions` / `.logs`.
- `verifyWebhookSignature` — HMAC SHA-256 over `${timestamp}.${rawBody}` via Web Crypto, constant-time comparison, 300s default tolerance.
- Decimal-string amount validation (floats rejected), generated `Idempotency-Key` on money-moving routes, `{ success, data, code }` envelope unwrapping, `SasPayError` with status / business code / field errors.
- Zero dependencies, ESM, Node 18+ and Cloudflare Workers, TypeScript declarations.
