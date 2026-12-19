// Cloudflare Worker example: SasPay webhook receiver.
// Secrets (wrangler secret put): SASPAY_WEBHOOK_SECRET
// Create the webhook in the SasPay dashboard (app.saspay.me, Developer section)
// and copy the signing_secret immediately — it is shown only once.
import { verifyWebhookSignature } from "../src/index.js";

export default {
  async fetch(request, env, ctx) {
    if (request.method !== "POST") {
      return new Response("Method not allowed", { status: 405 });
    }

    // ALWAYS verify on the raw body bytes, never on re-serialized JSON.
    const rawBody = await request.text();
    const valid = await verifyWebhookSignature({
      rawBody,
      signature: request.headers.get("x-webhook-signature"),
      timestamp: request.headers.get("x-webhook-timestamp"),
      secret: env.SASPAY_WEBHOOK_SECRET,
      // toleranceSeconds defaults to 300
    });
    if (!valid) {
      return new Response("Invalid signature", { status: 401 });
    }

    const { event, data } = JSON.parse(rawBody);

    // Answer fast, process in the background, and make processing idempotent:
    // the same event can be delivered more than once.
    ctx.waitUntil(handleEvent(event, data));
    return new Response("OK", { status: 200 });
  },
};

async function handleEvent(event, data) {
  switch (event) {
    case "transaction.success":
      // Deliver exactly once: unique constraint on data.id in your database.
      console.log("Payment succeeded:", data.id);
      break;
    case "transaction.failed":
      console.log("Payment failed:", data.id);
      break;
    case "webhook.test":
      console.log("Webhook test received — signature verification works.");
      break;
    default:
      console.log("Unhandled event:", event);
  }
}
