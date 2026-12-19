# Contributing

Thanks for helping improve saspay-js.

- This is an **unofficial** SDK. The SasPay API specification (`https://api.saspay.me/api/v1`) is the source of truth: do not invent endpoints, fields, statuses or events that are not in it.
- Zero dependencies, ESM, Node 18+ and Cloudflare Workers compatible (`fetch` + Web Crypto only).
- Amounts stay decimal strings; money-moving routes keep `Idempotency-Key` support.
- Never commit a real API key or webhook secret. Examples and tests use `sk_test_...` placeholders and mocked `fetch` — no test may call the real SasPay API.
- Run `npm test` before opening a pull request, and add tests for new behavior.
- Keep README.md (English) and README.fr.md (French) in sync.
