# saspay-js

> **Unofficial SDK — not affiliated with SasPay.** This is a community client for the SasPay API, built from its public specification (`https://api.saspay.me/api/v1`). For official support, use your SasPay dashboard.

Collect **mobile-money payments in Africa** from JavaScript: softpay push to the customer's phone (MTN, Moov, Wave, Orange Money…), hosted checkout, payouts to recipients, wallet transfers, and webhook signature verification.

Zero dependencies. Node.js 18+, Cloudflare Workers, Bun, Deno — anything with `fetch` and Web Crypto.

[Version française](README.fr.md)

This SDK was extracted from the payment layer of [UBINI](https://ubini.click), a contest-voting and ticketing platform in Africa that collects votes and ticket payments through SasPay across 19 countries.

## Install

```bash
npm install saspay-js
```

## Quick start

**Server-side only.** Your API key (`sk_test_...` sandbox, `sk_live_...` production) must never reach a browser, a mobile app, or a log.

```js
import { createSasPay } from "saspay-js";

const saspay = createSasPay({ apiKey: process.env.SASPAY_API_KEY });

// Softpay: push a payment request to the customer's phone.
const payment = await saspay.payments.softpay(
  {
    amount: "2500.00", // decimal string, never a float
    currency: "XOF",
    country: "BJ",
    network: "mtn_bj",
    description: "Abonnement mensuel",
    customer: { email: "client@example.com", phone: "+22997505050" },
  },
  { idempotencyKey: crypto.randomUUID() }, // one key per intention
);

// Wave, Orange Money, Djamo and card return a checkout_url: redirect to it,
// otherwise no payment happens.
if (payment.checkout_url) redirect(payment.checkout_url);

// Verify before delivering. Only SUCCESS authorizes delivery.
const verified = await saspay.payments.verify(payment.id);
if (verified.status === "SUCCESS") deliverOnce(verified.id);
```

## API

| Method | Route |
|---|---|
| `payments.softpay(payload, { idempotencyKey })` | `POST /payments/softpay/` |
| `payments.verify(id)` | `GET /payments/{id}/verify/` |
| `payments.retry(id, { idempotencyKey })` | `POST /payments/{id}/retry/` |
| `payments.confirmOtp(id, otp)` | `POST /payments/{id}/confirm-otp/` |
| `checkout.create(payload, { idempotencyKey })` | `POST /checkout-sessions/` |
| `checkout.status(id)` | `GET /checkout-sessions/{id}/status/` |
| `checkout.cancel(id)` | `POST /checkout-sessions/{id}/cancel/` |
| `payouts.initialize(payload, { idempotencyKey })` | `POST /payouts/initialize/` |
| `payouts.verify(id)` | `GET /payouts/{id}/verify/` |
| `walletTransfers.create(payload, { idempotencyKey })` | `POST /wallet-transfers/` |
| `countries.list()` | `GET /countries/` |
| `pricing.myRates()` | `GET /pricing/my-rates/` |
| `webhooks.list()` / `.subscriptions()` / `.logs()` | read-only webhook endpoints |
| `verifyWebhookSignature({ rawBody, signature, timestamp, secret })` | local HMAC check |

The `{ success, data, code }` envelope is unwrapped for you: methods resolve with `data` and throw `SasPayError` otherwise.

### Hosted checkout

```js
const session = await saspay.checkout.create({
  amount: "5000.00",
  currency: "XOF",
  description: "Facture #1042",
  customer_email: "client@example.com",
  customer_name: "Awa Sossou",
  return_url: "https://votre-site.com/merci",
});
redirect(session.checkout_url);
```

Never deliver on the redirect alone — verify the payment or wait for a verified webhook.

### Payouts

```js
await saspay.payouts.initialize(
  {
    amount: "10000.00",
    currency: "XOF",
    country: "BJ",
    customer: { email: "beneficiaire@example.com" },
    method: "mtn_bj",
    recipient: { msisdn: "+22997505050" },
  },
  { idempotencyKey: "payout-order-1042" },
);
```

Your server IP must be **whitelisted in the SasPay dashboard** first, otherwise payouts return `403 ip_not_whitelisted`. Payouts do not convert currencies: `currency` must match `country` (`422 currency_country_mismatch` otherwise).

### Webhooks

Create webhooks in the dashboard (the API is read-only for them) and copy the `signing_secret` immediately — it is shown once. Verify every delivery on the **raw body**:

```js
import { verifyWebhookSignature } from "saspay-js";

const valid = await verifyWebhookSignature({
  rawBody, // exact bytes received, never re-serialized JSON
  signature: headers["x-webhook-signature"],
  timestamp: headers["x-webhook-timestamp"],
  secret: process.env.SASPAY_WEBHOOK_SECRET,
});
if (!valid) return respond(401);
```

Events include `transaction.success`, `transaction.failed`, `settlement.*`, `wallet_transfer.*` and `webhook.test`. Answer 2xx fast, process in the background, and make processing idempotent — events can be delivered more than once. A full Cloudflare Worker receiver is in [`examples/cloudflare-worker.js`](examples/cloudflare-worker.js).

## Rules that keep you safe

- **Amounts are decimal strings**: `"2500.00"`, never `2500` or `2500.0`. The SDK rejects numbers and malformed strings before any request.
- **Idempotency**: money-moving routes send an `Idempotency-Key` (generated by default). One key per intention; a network retry of the same intention must reuse the **same** key — pass it explicitly when retrying. Same key + different body, or a call still in flight, returns `409`.
- **Fees**: `fee_charge_mode` is `ADD_ON` (payer pays fees on top) or `DEDUCTED` (taken from the amount). For accounting use `charged` (what the payer pays) and `net_amount` (what you receive), never `amount` alone.
- **Rate limit**: 300 authenticated requests/minute per account. On `429`, back off — `SasPayError.retryAfter` carries the `Retry-After` header when present.
- **Errors**: `SasPayError` exposes `status`, business `code` (e.g. `insufficient_balance`), `fieldErrors` for validation responses, and the raw `data`.

## Options

```js
createSasPay({
  apiKey,        // required, server-side
  baseUrl,       // default "https://api.saspay.me/api/v1"
  fetch,         // custom fetch implementation
  timeoutMs,     // default 30000; a timeout does not mean the payment failed — verify
  allowInBrowser // silence the browser warning (the key is still exposed)
});
```

## License

MIT © Bérenger ZOCLI — [UBINI](https://ubini.click)
