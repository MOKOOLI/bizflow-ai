# Commerce webhook integration

## Current connector

The first connector is a per-endpoint HMAC webhook receiver. It supports WooCommerce's `X-WC-Webhook-Signature` and generic senders that can provide an HMAC-SHA256 signature in `X-BizFlow-Signature`.

A dedicated Shopify app connector is not included yet. Shopify uses an app-level secret for webhook signatures, so the generated per-endpoint secret must not be used as a substitute.

## Setup

1. Sign in and create a workspace.
2. Open **Integrations** and create a named webhook endpoint.
3. Copy the HTTPS URL and the one-time signing secret.
4. In WooCommerce, open Settings → Advanced → Webhooks and create an order/customer webhook.
5. Paste the URL and the generated secret. Choose JSON delivery.
6. Send a test event. The connection changes from `pending` to `active` only after a valid signed event is accepted.

## Event intake contract

- `POST /api/webhooks/commerce/{organizationId}/{connectionId}`
- Raw JSON body is signed with HMAC-SHA256.
- WooCommerce signature is read from `X-WC-Webhook-Signature`.
- Generic senders may use `X-BizFlow-Signature` with a base64 or hex SHA-256 digest.
- WooCommerce delivery ID and topic headers are used when present; otherwise the event ID is derived from the payload hash.
- Events are deduplicated by `(store_connection_id, provider_event_id)`.
- The original JSON payload is stored in `commerce_events`; it is not yet used to send customer messages.

## Security controls

- Each endpoint gets an independent random secret.
- Secrets are encrypted with AES-256-GCM using `CREDENTIAL_ENCRYPTION_KEY`.
- Signatures are compared with a constant-time comparison.
- Webhook database work uses a transaction-local tenant context and a dedicated RLS policy.
- Invalid signatures never create events.
- The endpoint accepts at most 512 KiB per payload.
- No commerce admin API keys or passwords are requested.

## Not yet implemented

- Shopify app OAuth and app-secret verification.
- Payload normalization into canonical order/customer entities.
- Checkout abandonment detection and workflow triggering.
- Customer messaging, approval inbox, retries, and revenue attribution.
