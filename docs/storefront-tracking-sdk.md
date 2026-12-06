# BizFlow storefront tracking SDK

## Setup

1. In BizFlow, open Integrations and create a signed commerce endpoint.
2. Enter the exact storefront origin, for example `https://shop.example`. Only that origin is allowed to call the browser tracking endpoint.
3. Copy the one-time storefront tracking key and install the generated SDK snippet.
4. Keep the WooCommerce signing secret separate. The browser tracking key is a restricted public credential; never expose the HMAC signing secret in browser code.

The browser SDK is served from `/bizflow.js`. It sends only explicit abandonment events to:

`POST /api/storefront/{organizationId}/{connectionId}/events`

## Triggering an abandonment

The SDK intentionally does not infer abandonment from a checkout page view or a page unload. Integrate the call with a cart/checkout extension or a backend process that knows the checkout has actually been abandoned (for example, an unpaid checkout past the store's configured timeout).

```html
<script src="https://bizflow-ai-ai-bio1.vercel.app/bizflow.js" defer></script>
<script>
window.addEventListener("load", function () {
  BizFlow.init({
    endpoint: "https://bizflow-ai-ai-bio1.vercel.app/api/storefront/ORG_UUID/CONNECTION_UUID/events",
    trackingKey: "ONE_TIME_TRACKING_KEY"
  });
});
</script>
```

When the platform confirms abandonment:

```js
BizFlow.trackAbandonedCheckout({
  checkoutId: "checkout_12345",
  customerId: "external_customer_42",
  email: "customer@example.com",
  total: "89.90",
  currency: "USD"
});
```

Do not call this method merely because a visitor opened a checkout page. Do not pass card data, addresses, or other unnecessary personal information.

## Security and behavior

- The key is stored as a SHA-256 hash and shown once during endpoint creation.
- Requests require an exact allowlisted `Origin`, HTTPS (except localhost during development), and a valid tracking key.
- CORS preflight is checked against the same origin allowlist.
- The endpoint limits each connection to 120 accepted requests per minute.
- Payloads are limited to 16 KB; only a small allowlisted set of fields is stored.
- Only `checkout.abandoned` and `cart.abandoned` are accepted.
- A matching customer with recorded marketing consent `granted` gets a draft in the human approval queue. Otherwise the opportunity is marked `consent_required`.
- Approving a draft does not send a message. Outbound delivery remains disabled.
- The current rate limiter is per connection/minute; it is not a substitute for edge-level IP abuse protection for a high-volume public deployment.

## WooCommerce note

WooCommerce core webhooks do not natively report abandoned carts. Use a compatible cart-abandonment extension or a trusted server-side integration to call the SDK method when the extension confirms the checkout has crossed its abandonment threshold.
