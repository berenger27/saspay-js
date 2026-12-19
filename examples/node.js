// Server-side example (Node 18+). Run with a SANDBOX key first:
//   SASPAY_API_KEY=sk_test_... node examples/node.js
import { createSasPay, SasPayError } from "../src/index.js";

const saspay = createSasPay({ apiKey: process.env.SASPAY_API_KEY });

// 1. Check configuration: supported countries + your rates (otp_required flags).
console.log(await saspay.countries.list());
console.log(await saspay.pricing.myRates());

// 2. Softpay: push a payment request to the customer's phone (MTN Benin here).
//    One idempotency key per intention — reuse the SAME key if you retry.
try {
  const payment = await saspay.payments.softpay(
    {
      amount: "2500.00", // decimal string, never a float
      currency: "XOF",
      country: "BJ",
      network: "mtn_bj",
      description: "Abonnement mensuel",
      customer: {
        email: "client@example.com",
        first_name: "Awa",
        last_name: "Sossou",
        phone: "+22997505050",
      },
    },
    { idempotencyKey: crypto.randomUUID() },
  );

  // Wave / Orange Money / Djamo / card return a checkout_url: redirect to it.
  if (payment.checkout_url) {
    console.log("Redirect the customer to:", payment.checkout_url);
  }

  // 3. Verify before delivering anything. Only SUCCESS authorizes delivery.
  const verified = await saspay.payments.verify(payment.id);
  console.log(verified.status, verified.net_amount, verified.currency);
} catch (err) {
  if (err instanceof SasPayError) {
    console.error(err.status, err.code, err.message, err.fieldErrors ?? "");
  } else {
    throw err;
  }
}
