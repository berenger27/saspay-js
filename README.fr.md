# saspay-js

> **SDK non officiel — sans affiliation avec SasPay.** Client communautaire de l'API SasPay, construit à partir de sa spécification publique (`https://api.saspay.me/api/v1`). Pour le support officiel, passe par ton tableau de bord SasPay.

Encaisse des **paiements mobile money en Afrique** depuis JavaScript : push softpay sur le téléphone du client (MTN, Moov, Wave, Orange Money…), page de paiement hébergée, retraits vers bénéficiaires, transferts wallet et vérification de signature des webhooks.

Zéro dépendance. Node.js 18+, Cloudflare Workers, Bun, Deno — tout ce qui a `fetch` et Web Crypto.

[English version](README.md)

Ce SDK est extrait de la couche paiement d'[UBINI](https://ubini.click), plateforme de vote de concours et de billetterie en Afrique qui encaisse votes et billets via SasPay dans 19 pays.

## Installation

```bash
npm install saspay-js
```

## Démarrage rapide

**Côté serveur uniquement.** Ta clé API (`sk_test_...` en sandbox, `sk_live_...` en production) ne doit jamais arriver dans un navigateur, une app mobile ou un log.

```js
import { createSasPay } from "saspay-js";

const saspay = createSasPay({ apiKey: process.env.SASPAY_API_KEY });

// Softpay : pousser une demande de paiement sur le téléphone du client.
const payment = await saspay.payments.softpay(
  {
    amount: "2500.00", // chaîne décimale, jamais un flottant
    currency: "XOF",
    country: "BJ",
    network: "mtn_bj",
    description: "Abonnement mensuel",
    customer: { email: "client@example.com", phone: "+22997505050" },
  },
  { idempotencyKey: crypto.randomUUID() }, // une clé par intention
);

// Wave, Orange Money, Djamo et la carte renvoient un checkout_url :
// redirige le client dessus, sinon aucun paiement n'a lieu.
if (payment.checkout_url) redirect(payment.checkout_url);

// Vérifier avant de livrer. Seul SUCCESS autorise la livraison.
const verified = await saspay.payments.verify(payment.id);
if (verified.status === "SUCCESS") deliverOnce(verified.id);
```

## API

| Méthode | Route |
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
| `webhooks.list()` / `.subscriptions()` / `.logs()` | lecture seule |
| `verifyWebhookSignature({ rawBody, signature, timestamp, secret })` | contrôle HMAC local |

L'enveloppe `{ success, data, code }` est déballée pour toi : les méthodes renvoient `data` et lèvent `SasPayError` sinon.

### Page de paiement hébergée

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

Ne livre jamais sur la seule redirection — vérifie le paiement ou attends un webhook vérifié.

### Retraits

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

L'IP de ton serveur doit d'abord être **whitelistée dans le tableau de bord SasPay**, sinon les retraits renvoient `403 ip_not_whitelisted`. Pas de conversion automatique : `currency` doit correspondre au `country` (`422 currency_country_mismatch` sinon).

### Webhooks

Crée les webhooks dans le tableau de bord (l'API est en lecture seule pour eux) et copie le `signing_secret` immédiatement — il n'est affiché qu'une fois. Vérifie chaque livraison sur le **corps brut** :

```js
import { verifyWebhookSignature } from "saspay-js";

const valid = await verifyWebhookSignature({
  rawBody, // octets exacts reçus, jamais du JSON re-sérialisé
  signature: headers["x-webhook-signature"],
  timestamp: headers["x-webhook-timestamp"],
  secret: process.env.SASPAY_WEBHOOK_SECRET,
});
if (!valid) return respond(401);
```

Événements : `transaction.success`, `transaction.failed`, `settlement.*`, `wallet_transfer.*`, `webhook.test`. Réponds 2xx vite, traite en tâche de fond, et rends le traitement idempotent — un événement peut être livré plusieurs fois. Récepteur Cloudflare Worker complet dans [`examples/cloudflare-worker.js`](examples/cloudflare-worker.js).

## Règles de sécurité

- **Montants en chaînes décimales** : `"2500.00"`, jamais `2500` ni `2500.0`. Le SDK rejette les nombres et les chaînes mal formées avant tout appel.
- **Idempotence** : les routes qui déplacent de l'argent envoient une `Idempotency-Key` (générée par défaut). Une clé par intention ; un retry réseau de la même intention doit réutiliser la **même** clé — passe-la explicitement en cas de retry. Même clé + corps différent, ou appel encore en cours = `409`.
- **Frais** : `fee_charge_mode` vaut `ADD_ON` (le payeur paie les frais en plus) ou `DEDUCTED` (prélevés sur le montant). Pour la comptabilité : `charged` (ce que le payeur débourse) et `net_amount` (ce qui te revient), jamais `amount` seul.
- **Limite de débit** : 300 requêtes authentifiées/minute par compte. Sur `429`, espace les appels — `SasPayError.retryAfter` porte l'en-tête `Retry-After` quand il est présent.
- **Erreurs** : `SasPayError` expose `status`, le `code` métier (ex. `insufficient_balance`), `fieldErrors` pour les validations, et le corps brut `data`.

## Options

```js
createSasPay({
  apiKey,        // requis, côté serveur
  baseUrl,       // défaut "https://api.saspay.me/api/v1"
  fetch,         // implémentation fetch personnalisée
  timeoutMs,     // défaut 30000 ; un timeout ne veut pas dire échec — vérifie
  allowInBrowser // coupe l'avertissement navigateur (la clé reste exposée)
});
```

## Licence

MIT © Bérenger ZOCLI — [UBINI](https://ubini.click)
