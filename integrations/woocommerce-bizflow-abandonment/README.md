# BizFlow AI — WooCommerce Abandoned Checkout Adapter

Install this plugin on a WordPress site that runs WooCommerce.

## What it does

- Observes WooCommerce cart updates and classic checkout review updates.
- Schedules an inactivity check (15–1,440 minutes; default 30).
- Reschedules the check when the cart changes.
- Marks the pending checkout completed when classic checkout, Store API checkout, or payment hooks confirm an order.
- Sends a minimal signed server-to-server `checkout.abandoned` event to BizFlow.
- Uses the existing custom-webhook signing secret. The secret never enters browser JavaScript.
- Does not send email, SMS, WhatsApp, discounts, or other customer messages.

## Install

1. Zip the `bizflow-woocommerce-abandonment` directory.
2. In WordPress, open **Plugins → Add New → Upload Plugin**, upload the ZIP, and activate it.
3. Open **WooCommerce → BizFlow AI**.
4. Copy the BizFlow custom webhook endpoint and its signing secret from the integration connection in your BizFlow workspace.
5. Paste both into the settings, choose an inactivity threshold, and enable tracking.

The endpoint must be the full HTTPS URL:
`https://YOUR-BIZFLOW-HOST/api/webhooks/commerce/ORGANIZATION_UUID/CONNECTION_UUID`

## Event and privacy behavior

The adapter sends checkout ID, WooCommerce customer ID (when available), billing email (when available), amount, currency, event time, and source. It does not send cart line items, billing address, shipping address, phone, or names.

The local WordPress table stores a salted HMAC of the WooCommerce session ID plus the minimum checkout fields needed to schedule and deliver the event. Restrict WordPress database/admin access and reflect this processing in the store's privacy notice and retention policy. The plugin does not infer marketing permission from checkout activity.

BizFlow looks up an existing customer record. If the customer's marketing consent is not explicitly recorded as granted, the opportunity is placed in `consent_required`; no message is sent. If consent is granted, a draft is created for human approval. The approval queue does not deliver messages.

## Operational notes and limitations

- WordPress WP-Cron is traffic-driven. On low-traffic stores, configure a real server cron to call `wp-cron.php` regularly.
- Cart capture uses WooCommerce session/cart hooks. Test classic checkout and block/Store API checkout on the store's actual theme and extensions before enabling for all traffic.
- The adapter only marks a checkout complete when it can match the current session or billing email to the recorded checkout.
- Failed HTTP deliveries are not marked as sent; a later cart activity will schedule a fresh attempt. Configure server-side monitoring for WP-Cron and webhook delivery.
- This is an initial integration. Do not rely on it for legal compliance by itself; the merchant remains responsible for lawful basis, notices, retention, and marketing consent.

## Development

Run PHP syntax validation:

```bash
php -l bizflow-woocommerce-abandonment.php
```
