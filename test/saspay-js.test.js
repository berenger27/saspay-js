import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { createSasPay, SasPayError, verifyWebhookSignature } from "../src/index.js";

const API_KEY = "sk_test_placeholder";

function mockFetch(handler) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, init });
    const { status = 200, body = { success: true, data: {}, code: 200 }, headers = {} } =
      handler(url, init) || {};
    return {
      ok: status >= 200 && status < 300,
      status,
      headers: { get: (name) => headers[name.toLowerCase()] ?? null },
      text: async () => (typeof body === "string" ? body : JSON.stringify(body)),
    };
  };
  return { calls, fetchImpl };
}

function client(handler) {
  const { calls, fetchImpl } = mockFetch(handler);
  const saspay = createSasPay({ apiKey: API_KEY, fetch: fetchImpl });
  return { saspay, calls };
}

const softpayPayload = {
  amount: "2500.00",
  currency: "XOF",
  country: "BJ",
  network: "mtn_bj",
  customer: { email: "client@example.com", phone: "+22997505050" },
};

test("softpay: URL, auth header, idempotency key generated, envelope unwrapped", async () => {
  const { saspay, calls } = client(() => ({
    body: { success: true, data: { id: "pay_1", status: "PENDING", checkout_url: "" }, code: 200 },
  }));
  const payment = await saspay.payments.softpay(softpayPayload);
  assert.equal(payment.id, "pay_1");
  assert.equal(payment.status, "PENDING");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://api.saspay.me/api/v1/payments/softpay/");
  assert.equal(calls[0].init.method, "POST");
  assert.equal(calls[0].init.headers.Authorization, `Bearer ${API_KEY}`);
  assert.equal(calls[0].init.headers["Content-Type"], "application/json");
  assert.match(
    calls[0].init.headers["Idempotency-Key"],
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
  );
  assert.deepEqual(JSON.parse(calls[0].init.body), softpayPayload);
});

test("softpay: explicit idempotency key is reused as-is (retry of same intention)", async () => {
  const { saspay, calls } = client(() => ({}));
  await saspay.payments.softpay(softpayPayload, { idempotencyKey: "order-1042" });
  await saspay.payments.softpay(softpayPayload, { idempotencyKey: "order-1042" });
  assert.equal(calls[0].init.headers["Idempotency-Key"], "order-1042");
  assert.equal(calls[1].init.headers["Idempotency-Key"], "order-1042");
});

test("amounts: floats and malformed strings are rejected before any request", async () => {
  const { saspay, calls } = client(() => ({}));
  await assert.rejects(
    () => saspay.payments.softpay({ ...softpayPayload, amount: 2500.0 }),
    (err) => err instanceof SasPayError && err.code === "INVALID_AMOUNT",
  );
  await assert.rejects(
    () => saspay.payments.softpay({ ...softpayPayload, amount: "2500" }),
    (err) => err.code === "INVALID_AMOUNT",
  );
  await assert.rejects(
    () => saspay.checkout.create({ amount: "5 000.00", currency: "XOF", customer_email: "a@b.c", customer_name: "A" }),
    (err) => err.code === "INVALID_AMOUNT",
  );
  assert.equal(calls.length, 0);
});

test("verify: GET /payments/{id}/verify/ with encoded id", async () => {
  const { saspay, calls } = client(() => ({
    body: { success: true, data: { id: "pay 1", status: "SUCCESS", net_amount: "2400.00", currency: "XOF" }, code: 200 },
  }));
  const payment = await saspay.payments.verify("pay 1");
  assert.equal(payment.status, "SUCCESS");
  assert.equal(calls[0].url, "https://api.saspay.me/api/v1/payments/pay%201/verify/");
  assert.equal(calls[0].init.method, "GET");
  assert.equal(calls[0].init.body, undefined);
});

test("retry and confirmOtp hit their documented routes", async () => {
  const { saspay, calls } = client(() => ({}));
  await saspay.payments.retry("pay_1", { idempotencyKey: "retry-1" });
  await saspay.payments.confirmOtp("pay_1", "123456");
  assert.equal(calls[0].url, "https://api.saspay.me/api/v1/payments/pay_1/retry/");
  assert.equal(calls[0].init.headers["Idempotency-Key"], "retry-1");
  assert.equal(calls[1].url, "https://api.saspay.me/api/v1/payments/pay_1/confirm-otp/");
  assert.deepEqual(JSON.parse(calls[1].init.body), { otp: "123456" });
});

test("checkout: create, status, cancel", async () => {
  const { saspay, calls } = client((url) =>
    url.endsWith("/checkout-sessions/")
      ? { body: { success: true, data: { id: "cs_1", slug: "abc", checkout_url: "https://pay.example/abc" }, code: 200 } }
      : {},
  );
  const session = await saspay.checkout.create({
    amount: "5000.00",
    currency: "XOF",
    customer_email: "client@example.com",
    customer_name: "Awa Sossou",
    return_url: "https://votre-site.com/merci",
  });
  assert.equal(session.checkout_url, "https://pay.example/abc");
  await saspay.checkout.status("cs_1");
  await saspay.checkout.cancel("cs_1");
  assert.equal(calls[1].url, "https://api.saspay.me/api/v1/checkout-sessions/cs_1/status/");
  assert.equal(calls[1].init.method, "GET");
  assert.equal(calls[2].url, "https://api.saspay.me/api/v1/checkout-sessions/cs_1/cancel/");
  assert.equal(calls[2].init.method, "POST");
});

test("payout: initialize sends idempotency key, verify reads status", async () => {
  const { saspay, calls } = client(() => ({}));
  await saspay.payouts.initialize(
    {
      amount: "10000.00",
      currency: "XOF",
      country: "BJ",
      customer: { email: "beneficiaire@example.com" },
      method: "mtn_bj",
      recipient: { msisdn: "+22997505050" },
    },
    { idempotencyKey: "payout-7" },
  );
  await saspay.payouts.verify("po_1");
  assert.equal(calls[0].url, "https://api.saspay.me/api/v1/payouts/initialize/");
  assert.equal(calls[0].init.headers["Idempotency-Key"], "payout-7");
  assert.equal(calls[1].url, "https://api.saspay.me/api/v1/payouts/po_1/verify/");
});

test("walletTransfers, countries, pricing, webhooks read routes", async () => {
  const { saspay, calls } = client(() => ({}));
  await saspay.walletTransfers.create({ amount: "1000.00" }, { idempotencyKey: "wt-1" });
  await saspay.countries.list();
  await saspay.pricing.myRates();
  await saspay.webhooks.list();
  await saspay.webhooks.subscriptions();
  await saspay.webhooks.logs();
  assert.deepEqual(
    calls.map((c) => `${c.init.method} ${c.url.replace("https://api.saspay.me/api/v1", "")}`),
    [
      "POST /wallet-transfers/",
      "GET /countries/",
      "GET /pricing/my-rates/",
      "GET /merchant-webhooks/",
      "GET /merchant-webhook-subscriptions/",
      "GET /webhook-logs/",
    ],
  );
  assert.equal(calls[0].init.headers["Idempotency-Key"], "wt-1");
});

test("errors: 401, 403 ip_not_whitelisted, 422 business code, 429 retry-after", async () => {
  const cases = [
    { status: 401, body: { success: false, error: { message: "Invalid API key", code: "unauthorized" }, code: 401 }, code: "unauthorized" },
    { status: 403, body: { success: false, error: { message: "IP not whitelisted", code: "ip_not_whitelisted" }, code: 403 }, code: "ip_not_whitelisted" },
    { status: 422, body: { success: false, error: { message: "Insufficient balance", code: "insufficient_balance" }, code: 422 }, code: "insufficient_balance" },
  ];
  for (const { status, body, code } of cases) {
    const { saspay } = client(() => ({ status, body }));
    await assert.rejects(
      () => saspay.payments.verify("pay_1"),
      (err) => err instanceof SasPayError && err.status === status && err.code === code,
    );
  }
  const { saspay } = client(() => ({
    status: 429,
    body: { success: false, error: { message: "Too many requests", code: "rate_limited" }, code: 429 },
    headers: { "retry-after": "30" },
  }));
  await assert.rejects(
    () => saspay.countries.list(),
    (err) => err.status === 429 && err.retryAfter === "30",
  );
});

test("errors: validation shape { field: [messages] } becomes fieldErrors", async () => {
  const { saspay } = client(() => ({
    status: 400,
    body: { network: ["This field is required."], amount: ["A valid number is required."] },
  }));
  await assert.rejects(
    () => saspay.payments.softpay(softpayPayload),
    (err) =>
      err.status === 400 &&
      err.fieldErrors.network[0] === "This field is required." &&
      /network/.test(err.message),
  );
});

test("missing apiKey throws immediately", () => {
  assert.throws(() => createSasPay({}), (err) => err.code === "MISSING_API_KEY");
});

test("webhook signature: valid, tampered body, wrong secret, stale timestamp", async () => {
  const secret = "whsec_test_placeholder";
  const rawBody = JSON.stringify({ event: "transaction.success", data: { id: "pay_1" } });
  const timestamp = "1766188800";
  const signature = createHmac("sha256", secret).update(`${timestamp}.${rawBody}`).digest("hex");
  const nowSeconds = Number(timestamp) + 10;

  assert.equal(
    await verifyWebhookSignature({ rawBody, signature, timestamp, secret, nowSeconds }),
    true,
  );
  // Raw bytes input works too.
  assert.equal(
    await verifyWebhookSignature({
      rawBody: new TextEncoder().encode(rawBody),
      signature,
      timestamp,
      secret,
      nowSeconds,
    }),
    true,
  );
  assert.equal(
    await verifyWebhookSignature({ rawBody: rawBody.replace("pay_1", "pay_2"), signature, timestamp, secret, nowSeconds }),
    false,
  );
  assert.equal(
    await verifyWebhookSignature({ rawBody, signature, timestamp, secret: "whsec_other", nowSeconds }),
    false,
  );
  // Older than the 300s tolerance: rejected even with a valid signature.
  assert.equal(
    await verifyWebhookSignature({
      rawBody,
      signature,
      timestamp,
      secret,
      nowSeconds: Number(timestamp) + 301,
    }),
    false,
  );
  assert.equal(
    await verifyWebhookSignature({ rawBody, signature: "zz", timestamp, secret, nowSeconds }),
    false,
  );
});
