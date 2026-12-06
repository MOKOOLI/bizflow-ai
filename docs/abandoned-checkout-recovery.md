# Abandoned checkout recovery event contract

BizFlow creates a recovery opportunity only from an explicit, signed commerce event whose event type contains the word `abandoned` (for example, `checkout.abandoned` or `cart.abandoned`).

## Important integration note

WooCommerce does not emit abandoned-cart webhooks as a standard core webhook topic. A cart-tracking extension, storefront integration, or custom event producer must detect abandonment and send the event to the store connection's signed BizFlow webhook endpoint. Ordinary order-created or checkout-created events are not treated as abandoned checkouts.

## Payload

Send a JSON object with these recommended fields:

```json
{
  "event_type": "checkout.abandoned",
  "checkout_id": "checkout_12345",
  "customer_id": "external_customer_42",
  "email": "customer@example.com",
  "total": "89.90",
  "currency": "USD",
  "created_at": "2026-12-06T10:00:00Z"
}
```

The event must use the connection's configured HMAC signature header. The webhook accepts `x-bizflow-signature` (or WooCommerce's `x-wc-webhook-signature`) and uses the connection secret to verify the raw request body.

## Eligibility and approval safeguards

- Customer matching uses the external customer ID for the same store connection, then an existing normalized email match. The event does not silently grant marketing consent or create an opt-in.
- A recovery draft is prepared only when the matched customer has `marketing_consent = granted`.
- If consent is unknown, denied, withdrawn, or no customer can be matched, the opportunity is marked `consent_required` and no outbound draft approval is created.
- Eligible drafts enter the human approval queue. Approving a draft records the decision but does not send a message.
- Outbound delivery remains disabled until a messaging provider, unsubscribe handling, and delivery audit are implemented.
- The default attribution window is 72 hours. Potential checkout value is not reported as recovered revenue; a later order must be matched before an opportunity can be marked recovered.

## Example integration test

Use a non-production test store and a test customer with documented marketing consent. Send a correctly signed `checkout.abandoned` event, then verify the opportunity appears in `/opportunities` and the draft appears in the approval queue. Do not use real customer data in test payloads.
