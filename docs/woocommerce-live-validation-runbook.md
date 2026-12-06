# WooCommerce production validation runbook

This runbook verifies a merchant-owned **test store** against BizFlow's signed webhook receiver. It does not require sharing store credentials, webhook secrets, customer data, or admin access with BizFlow support.

## Preconditions

- Use a staging/test WooCommerce store, not a live merchant store.
- In BizFlow, sign in and create a dedicated test workspace and a named webhook connection.
- Copy the endpoint URL and signing secret directly into WooCommerce's webhook configuration. Never paste the secret into chat, an issue, screenshots, or logs.
- Confirm the deployed BizFlow application is on the commit containing webhook observability migration `0014`.
- Use synthetic customer details and a low-value test order. Do not use a real customer's personal information.
- Keep outbound messaging disabled. BizFlow's current connector does not send recovery messages.

## Automated synthetic smoke test

The repository includes `scripts/woocommerce-webhook-smoke.mjs`, a dependency-free Node.js helper that sends a synthetic order, replays the same delivery ID, and checks an invalid signature. It is an optional shortcut for the first three cases in the matrix; it does not replace testing WooCommerce's own delivery behavior or dashboard verification.

Run it only against a dedicated staging connection. Keep the signing secret in your local shell or secret manager; never paste it into chat or commit it to the repository.

Required environment variables:

- `BIZFLOW_WEBHOOK_URL`: full BizFlow staging webhook endpoint.
- `BIZFLOW_WEBHOOK_SECRET`: that connection's signing secret.
- `BIZFLOW_WEBHOOK_ENV=staging`.
- `BIZFLOW_WEBHOOK_STAGING_HOST`: exact hostname from the endpoint URL, without scheme or path.
- `BIZFLOW_WEBHOOK_SMOKE_TEST=1`: explicit execution confirmation.

Example (macOS/Linux shell; replace placeholders locally):

```sh
export BIZFLOW_WEBHOOK_URL='https://<staging-host>/api/webhooks/commerce/<organization-uuid>/<connection-uuid>'
export BIZFLOW_WEBHOOK_SECRET='<local-staging-secret>'
export BIZFLOW_WEBHOOK_ENV='staging'
export BIZFLOW_WEBHOOK_STAGING_HOST='<staging-host>'
export BIZFLOW_WEBHOOK_SMOKE_TEST='1'
node scripts/woocommerce-webhook-smoke.mjs
```

The helper rejects the canonical production hostname, requires an exact staging-host match, requires HTTPS (except localhost), and validates the endpoint path. It prints only pass/fail summaries and HTTP status codes. Unset the variables after the run. Do not run this against a merchant's production connection.

## Test matrix

| Case | Action in the test store | Expected result |
| --- | --- | --- |
| Valid order event | Create a synthetic order and let WooCommerce deliver its signed order event. | Receiver accepts the event; connection becomes active; one ledger event and one normalized order are visible in the tenant's data. |
| Duplicate delivery | Redeliver the exact same event with the same WooCommerce delivery ID and valid signature. | Request is safely acknowledged as a duplicate; no second ledger event or order is created; duplicate-delivery aggregate increments once. |
| Invalid signature | In the test store only, send a payload with an intentionally incorrect signature. | Receiver rejects it with HTTP 401; no commerce event/order is created; invalid-signature aggregate increments once. |
| Oversized body | Send a test payload larger than 512 KiB. | Receiver rejects it with HTTP 413 before database processing. |
| Paused connection | Pause the test connection and send a correctly signed event. | Receiver rejects processing; no event/order is created. |
| Revoked connection | Revoke a disposable test connection and send a correctly signed event. | Receiver rejects processing; no event/order is created. |

**Important:** invalid-signature telemetry increments only after the endpoint has found the connection and attempted HMAC verification. Missing signatures, malformed requests, unknown endpoints, and disabled connections are rejected earlier and are not all represented by this counter.

## Integration Health verification

After the tests, sign in to the same BizFlow workspace and open **Integrations → Integration Health**.

Verify that the test connection shows:
- Active status and the latest accepted event timestamp/type.
- Accepted event count increased by one for the valid order event, not by two after the duplicate.
- Duplicate-delivery count increased by one.
- Invalid-signature count increased by one.
- Last duplicate and invalid-signature timestamps are populated.

The dashboard is tenant-scoped and read-only. Aggregate counters are not a per-request audit log and do not contain raw payloads, customer details, IP addresses, or signing material.

## Abandoned-checkout adapter (separate validation)

WooCommerce does not emit a native abandoned-checkout event. If testing the companion plugin:
1. Install the plugin only on the staging store.
2. Configure its endpoint URL and secret in WordPress → WooCommerce → BizFlow AI.
3. Test both classic checkout and Store API/block checkout with the actual staging theme/extensions.
4. Confirm a `checkout.abandoned` event is accepted only after the configured inactivity threshold.
5. Test consent states explicitly: unknown/not-granted consent must remain `consent_required`; granted consent may create a draft requiring human approval.
6. Verify no email, SMS, WhatsApp, discount, or other outbound action is sent.

Use a real server cron for WP-Cron on low-traffic stores, as documented in the plugin README.

## Evidence to record (no secrets or personal data)

Record only:
- UTC test time;
- test case name;
- HTTP status;
- synthetic event/order reference;
- before/after aggregate counter values;
- whether the dashboard matched the expected result.

Do not attach request bodies, authorization headers, webhook secrets, customer names/emails/phones/addresses, or screenshots containing them.

## Exit criteria and limitations

The integration is considered end-to-end validated only when all applicable cases pass on a merchant-owned staging store and the dashboard reflects the results. CI passing, a READY Vercel deployment, and successful database migration are necessary but are **not** substitutes for this live test.

A matched order inside the 72-hour attribution window is an operational association, not proof that a recovery message caused the purchase or produced causal revenue lift.
