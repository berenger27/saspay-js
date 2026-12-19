// saspay-js — unofficial JavaScript SDK for SasPay (https://api.saspay.me/api/v1).
// Not affiliated with SasPay. Server-side only: never expose your API key in a browser.

export const DEFAULT_BASE_URL = "https://api.saspay.me/api/v1";

export const PAYMENT_STATUSES = ["PENDING", "SUCCESS", "FAILED"];

export const WEBHOOK_EVENTS = [
  "transaction.created",
  "transaction.success",
  "transaction.failed",
  "transaction.cancelled",
  "settlement.requested",
  "settlement.approved",
  "settlement.success",
  "settlement.failed",
  "settlement.cancelled",
  "wallet_transfer.requested",
  "wallet_transfer.completed",
  "wallet_transfer.rejected",
  "webhook.test",
];

export class SasPayError extends Error {
  /**
   * @param {string} message
   * @param {{status?: number|null, code?: string|null, fieldErrors?: object|null, data?: unknown, retryAfter?: string|null}} [options]
   */
  constructor(message, options = {}) {
    super(message);
    this.name = "SasPayError";
    /** HTTP status, or null for client-side / network errors. */
    this.status = options.status ?? null;
    /** Business error code from the API (e.g. "insufficient_balance"), or a client-side code. */
    this.code = options.code ?? null;
    /** Validation errors by field: { field: ["message", ...] }, when the API returns them. */
    this.fieldErrors = options.fieldErrors ?? null;
    /** Raw response body, when available. */
    this.data = options.data ?? null;
    /** Retry-After header value on 429 responses, when present. */
    this.retryAfter = options.retryAfter ?? null;
  }
}

const AMOUNT_RE = /^(0|[1-9]\d*)\.\d{2}$/;

/**
 * SasPay amounts are decimal strings ("2500.00"), never floats.
 * Throws a SasPayError with code INVALID_AMOUNT otherwise.
 */
export function assertAmount(value, field = "amount") {
  if (typeof value === "number") {
    throw new SasPayError(
      `${field} must be a decimal string like "2500.00", not a number. Floats lose money; pass a string.`,
      { code: "INVALID_AMOUNT" },
    );
  }
  if (typeof value !== "string" || !AMOUNT_RE.test(value)) {
    throw new SasPayError(
      `${field} must be a decimal string with two decimals, like "2500.00". Got: ${JSON.stringify(value)}`,
      { code: "INVALID_AMOUNT" },
    );
  }
  return value;
}

function randomUuid() {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  if (c && typeof c.getRandomValues === "function") {
    const bytes = c.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  // Node 18 has no global crypto by default. An idempotency key only needs
  // to be unique per intention, so fall back to time + Math.random bytes.
  const bytes = new Uint8Array(16);
  for (let i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function isPlainObject(v) {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

/** Detect the { field: ["message"] } validation-error shape. */
function asFieldErrors(body) {
  if (!isPlainObject(body)) return null;
  if ("success" in body || "error" in body) return null;
  const entries = Object.entries(body);
  if (entries.length === 0) return null;
  const ok = entries.every(
    ([, v]) => Array.isArray(v) && v.every((m) => typeof m === "string"),
  );
  return ok ? body : null;
}

export function createSasPay(options = {}) {
  const {
    apiKey,
    baseUrl = DEFAULT_BASE_URL,
    fetch: fetchImpl = globalThis.fetch,
    timeoutMs = 30000,
    allowInBrowser = false,
  } = options;

  if (!apiKey || typeof apiKey !== "string") {
    throw new SasPayError(
      "createSasPay({ apiKey }) is required. Use a server-side key: sk_test_... in sandbox, sk_live_... in production.",
      { code: "MISSING_API_KEY" },
    );
  }
  if (typeof fetchImpl !== "function") {
    throw new SasPayError("No fetch implementation available. Pass { fetch } explicitly.", {
      code: "NO_FETCH",
    });
  }
  if (!allowInBrowser && typeof window !== "undefined" && typeof document !== "undefined") {
    console.warn(
      "[saspay-js] WARNING: this SDK holds a secret API key and must run on a server only. " +
        "Using it in a browser exposes your sk_test_/sk_live_ key to every visitor. " +
        "Move the call to your backend. (Pass allowInBrowser: true to silence this warning.)",
    );
  }

  const root = String(baseUrl).replace(/\/+$/, "");

  async function request(method, path, { body, idempotencyKey } = {}) {
    const headers = {
      Authorization: `Bearer ${apiKey}`,
      Accept: "application/json",
    };
    if (body !== undefined) headers["Content-Type"] = "application/json";
    if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;

    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timer =
      controller && timeoutMs > 0
        ? setTimeout(() => controller.abort(), timeoutMs)
        : null;

    let response;
    try {
      response = await fetchImpl(`${root}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller ? controller.signal : undefined,
      });
    } catch (err) {
      const timedOut = err && (err.name === "AbortError" || err.name === "TimeoutError");
      throw new SasPayError(
        timedOut
          ? `SasPay request timed out after ${timeoutMs}ms (${method} ${path}). The operation may still have happened server-side: verify before retrying, and reuse the same Idempotency-Key.`
          : `SasPay request failed (${method} ${path}): ${err && err.message ? err.message : String(err)}`,
        { code: timedOut ? "TIMEOUT" : "NETWORK_ERROR" },
      );
    } finally {
      if (timer) clearTimeout(timer);
    }

    const text = await response.text();
    let parsed = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = null;
      }
    }

    const retryAfter =
      response.headers && typeof response.headers.get === "function"
        ? response.headers.get("retry-after")
        : null;

    if (!response.ok || (isPlainObject(parsed) && parsed.success === false)) {
      const fieldErrors = asFieldErrors(parsed);
      const apiError = isPlainObject(parsed) && isPlainObject(parsed.error) ? parsed.error : null;
      const message =
        (apiError && apiError.message) ||
        (fieldErrors
          ? `Validation failed: ${Object.entries(fieldErrors)
              .map(([f, msgs]) => `${f}: ${msgs.join(", ")}`)
              .join("; ")}`
          : `SasPay API error ${response.status} on ${method} ${path}`);
      throw new SasPayError(message, {
        status: response.status,
        code: (apiError && apiError.code) || null,
        fieldErrors,
        data: parsed ?? text,
        retryAfter,
      });
    }

    // Unwrap the { success, data, code } envelope when present.
    if (isPlainObject(parsed) && "success" in parsed && "data" in parsed) {
      return parsed.data;
    }
    return parsed;
  }

  const enc = (id) => encodeURIComponent(String(id));

  async function moneyCall(method, path, payload, opts = {}) {
    if (isPlainObject(payload) && "amount" in payload) assertAmount(payload.amount);
    // One key per intention: generated by default, but a network retry of the
    // SAME intention must reuse the SAME key — pass it explicitly when retrying.
    const idempotencyKey = opts.idempotencyKey || randomUuid();
    return request(method, path, { body: payload ?? {}, idempotencyKey });
  }

  return {
    payments: {
      /**
       * POST /payments/softpay/ — push a payment request to the customer's phone.
       * Required: amount ("2500.00"), currency, country, network, customer.
       * If the response has a non-empty checkout_url, redirect the customer to it
       * (Wave, Orange Money, Djamo, card), otherwise no payment happens.
       */
      softpay(payload, opts = {}) {
        return moneyCall("POST", "/payments/softpay/", payload, opts);
      },
      /** GET /payments/{id}/verify/ — the only status that authorizes delivery is SUCCESS. */
      verify(id) {
        return request("GET", `/payments/${enc(id)}/verify/`);
      },
      /** POST /payments/{id}/retry/ — retry a FAILED payment without a new transaction. */
      retry(id, opts = {}) {
        return moneyCall("POST", `/payments/${enc(id)}/retry/`, opts.body ?? {}, opts);
      },
      /** POST /payments/{id}/confirm-otp/ — confirm the OTP the customer received after the push. */
      confirmOtp(id, otp) {
        return request("POST", `/payments/${enc(id)}/confirm-otp/`, { body: { otp } });
      },
    },

    checkout: {
      /**
       * POST /checkout-sessions/ — hosted checkout page.
       * Required: amount, currency, customer_email, customer_name.
       * Redirect the customer to the returned checkout_url.
       */
      async create(payload, opts = {}) {
        if (isPlainObject(payload) && "amount" in payload) assertAmount(payload.amount);
        return request("POST", "/checkout-sessions/", {
          body: payload,
          idempotencyKey: opts.idempotencyKey,
        });
      },
      /** GET /checkout-sessions/{id}/status/ */
      status(id) {
        return request("GET", `/checkout-sessions/${enc(id)}/status/`);
      },
      /** POST /checkout-sessions/{id}/cancel/ */
      cancel(id) {
        return request("POST", `/checkout-sessions/${enc(id)}/cancel/`, { body: {} });
      },
    },

    payouts: {
      /**
       * POST /payouts/initialize/ — pay a mobile-money recipient.
       * Required: amount, currency, country, customer, method, recipient.
       * Your server IP must be whitelisted in the SasPay dashboard, otherwise
       * the API returns 403 ip_not_whitelisted. No automatic currency conversion:
       * currency must match the country (422 currency_country_mismatch otherwise).
       */
      initialize(payload, opts = {}) {
        return moneyCall("POST", "/payouts/initialize/", payload, opts);
      },
      /** GET /payouts/{id}/verify/ */
      verify(id) {
        return request("GET", `/payouts/${enc(id)}/verify/`);
      },
    },

    walletTransfers: {
      /** POST /wallet-transfers/ — fields follow the SasPay API specification. */
      create(payload, opts = {}) {
        return moneyCall("POST", "/wallet-transfers/", payload, opts);
      },
    },

    countries: {
      /** GET /countries/ — supported countries (public endpoint). */
      list() {
        return request("GET", "/countries/");
      },
    },

    pricing: {
      /** GET /pricing/my-rates/ — your rates per network, including otp_required flags. */
      myRates() {
        return request("GET", "/pricing/my-rates/");
      },
    },

    webhooks: {
      /** GET /merchant-webhooks/ — read-only; create/edit webhooks in the dashboard. */
      list() {
        return request("GET", "/merchant-webhooks/");
      },
      /** GET /merchant-webhook-subscriptions/ — read-only. */
      subscriptions() {
        return request("GET", "/merchant-webhook-subscriptions/");
      },
      /** GET /webhook-logs/ — read-only delivery logs. */
      logs() {
        return request("GET", "/webhook-logs/");
      },
    },
  };
}

function toBytes(value) {
  if (typeof value === "string") return new TextEncoder().encode(value);
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  throw new SasPayError("rawBody must be a string, Uint8Array or ArrayBuffer (the exact bytes received).", {
    code: "INVALID_RAW_BODY",
  });
}

function constantTimeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Verify a SasPay webhook signature.
 * HMAC SHA-256 (lowercase hex) over `${timestamp}.${rawBody}`, keyed with the
 * signing secret shown once when the webhook was created in the dashboard.
 * Always pass the RAW body bytes — never a re-serialized JSON object.
 *
 * @returns {Promise<boolean>} false on mismatch or stale timestamp; never throws on bad signatures.
 */
export async function verifyWebhookSignature({
  rawBody,
  signature,
  timestamp,
  secret,
  toleranceSeconds = 300,
  nowSeconds = Math.floor(Date.now() / 1000),
} = {}) {
  if (!secret || typeof secret !== "string") {
    throw new SasPayError("verifyWebhookSignature: secret (the webhook signing_secret) is required.", {
      code: "MISSING_WEBHOOK_SECRET",
    });
  }
  if (!signature || typeof signature !== "string") return false;
  const ts = Number(timestamp);
  if (!Number.isFinite(ts)) return false;
  if (Math.abs(nowSeconds - ts) > toleranceSeconds) return false;

  const prefix = new TextEncoder().encode(`${timestamp}.`);
  const body = toBytes(rawBody);
  const message = new Uint8Array(prefix.length + body.length);
  message.set(prefix, 0);
  message.set(body, prefix.length);

  let subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (!subtle) {
    // Node 18: Web Crypto lives in node:crypto, not on the global.
    try {
      const nodeCrypto = await import("node:crypto");
      subtle = nodeCrypto.webcrypto && nodeCrypto.webcrypto.subtle;
    } catch {
      subtle = null;
    }
  }
  if (!subtle) {
    throw new SasPayError(
      "Web Crypto (crypto.subtle) is unavailable in this runtime; cannot verify the webhook signature.",
      { code: "NO_WEB_CRYPTO" },
    );
  }
  const key = await subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const digest = await subtle.sign("HMAC", key, message);
  const expected = [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return constantTimeEqual(expected, signature.toLowerCase());
}

export default createSasPay;
