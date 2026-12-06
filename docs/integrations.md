# Commerce webhook integration

## Current connector

BizFlow provides a per-endpoint HMAC-SHA256 webhook receiver for WooCommerce and other senders that can sign the exact raw JSON request body with the endpoint secret.

- WooCommerce native webhooks use `X-WC-Webhook-Signature`.
- Generic HMAC-compatible senders may use `X-BizFlow-Signature` with a base64 or hex SHA-256 digest.
- The companion WooCommerce abandoned-checkout adapter uses the same endpoint and sends `X-BizFlow-Signature`.
- A dedicated Shopify app connector is **not** included. Shopify uses an app-level secret, so do not use the generated per-endpoint secret as a substitute.

## Setup: signed order events

1. Sign in and create a workspace.
2. Open **Integrations** and create a named webhook endpoint.
3. Copy the HTTPS URL and one-time signing secret. Store the secret securely.
4. In WooCommerce, open **Settings → Advanced → Webhooks** and create an order webhook (for example, order created and order updated).
5. Paste the BizFlow URL and generated secret. Choose JSON delivery.
6. Send a test event. The connection changes from `pending` to `active` only after a valid signed event is accepted.

## Setup: abandoned checkout events

WooCommerce does not emit a native abandoned-checkout event. Use the companion plugin at `integrations/woocommerce-bizflow-abandonment`:

1. Install and activate the plugin on the WordPress/WooCommerce store.
2. In BizFlow **Integrations**, create a named endpoint.
3. In WordPress **WooCommerce → BizFlow AI**, paste the endpoint URL and signing secret.
4. Select an inactivity threshold and enable tracking.
5. Test classic checkout and Store API/block checkout against the store's actual theme and extensions. Configure a real server cron for WP-Cron on low-traffic stores.

The adapter sends a minimal `checkout.abandoned` event from the server. It does not send email, SMS, WhatsApp, discounts, or other customer messages. Review the plugin README for local retention, privacy, and operational limitations.

## Event intake and processing

- Endpoint: `POST /api/webhooks/commerce/{organizationId}/{connectionId}`.
- The signature is verified against the exact raw request body before database writes.
- WooCommerce delivery ID and topic headers are used when present; otherwise the event ID is derived from the payload hash.
- Events are deduplicated by `(store_connection_id, provider_event_id)`.
- The raw event ledger stores a recursively scrubbed payload; customer contact/address fields are not duplicated there.
- Signed order events are normalized into tenant-scoped customer and order records.
- Explicit abandoned-checkout events can create a recovery opportunity. Customer matching is scoped to the originating store connection.
- Unknown or non-granted marketing consent results in `consent_required`. Granted consent creates a draft that still requires human approval.
- Approval does not send a message. Outbound delivery is not enabled by this connector.

## Security controls

- Each endpoint gets an independent random secret.
- Secrets are encrypted with AES-256-GCM using `CREDENTIAL_ENCRYPTION_KEY`.
- Signatures are compared with a constant-time comparison.
- Webhook database work uses a transaction-local tenant context and RLS policies.
- Invalid signatures never create events.
- The endpoint accepts at most 512 KiB per payload.
- No commerce admin API keys or passwords are requested.

## Not yet implemented

- Dedicated Shopify app OAuth and app-secret verification.
- Automated customer messaging and outbound delivery integrations.
- Production end-to-end validation against a merchant-owned WooCommerce test store.
- Causal revenue-lift measurement. A matched order within the attribution window is an operational association, not proof that a recovery message caused the purchase.
