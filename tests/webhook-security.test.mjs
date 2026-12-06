import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { stripSensitiveWebhookFields } from "../src/lib/integrations/webhook-payload.ts";
import { verifyWebhookSignature } from "../src/lib/integrations/crypto.ts";
import { normalizeExternalCustomerId } from "../src/lib/integrations/customer-identity.ts";

test("removes customer PII recursively while retaining useful event facts", () => {
  const cleaned = stripSensitiveWebhookFields({
    id: 842,
    status: "processing",
    total: "29.95",
    customer_id: 17,
    billing: { email: "buyer@example.com", first_name: "Ada" },
    billing_email: "buyer@example.com",
    phone_number: "+4912345",
    shipping_address: { address_1: "Example street 1", postcode: "12345" },
    line_items: [
      { product_id: 4, name: "Notebook", metadata: { phone: "+4912345", color: "blue" } }
    ]
  });

  assert.deepEqual(cleaned, {
    id: 842,
    status: "processing",
    total: "29.95",
    line_items: [
      { product_id: 4, name: "Notebook", metadata: { color: "blue" } }
    ]
  });
});

test("accepts the exact WooCommerce adapter signature header format", () => {
  const secret = "test-webhook-secret";
  const rawBody = '{"event_type":"checkout.abandoned","checkout_id":"wc_test_123"}';
  const digest = createHmac("sha256", secret).update(rawBody, "utf8").digest("base64");

  // The companion WordPress adapter sends this prefix in X-BizFlow-Signature.
  assert.equal(verifyWebhookSignature(secret, rawBody, `sha256=${digest}`), true);
  assert.equal(verifyWebhookSignature(secret, rawBody, digest), true);
  assert.equal(verifyWebhookSignature(secret, rawBody + " ", `sha256=${digest}`), false);
  assert.equal(verifyWebhookSignature(secret, rawBody, "sha256=not-a-signature"), false);
});


test("does not treat WooCommerce guest customer ID zero as a shared identity", () => {
  assert.equal(normalizeExternalCustomerId(0), null);
  assert.equal(normalizeExternalCustomerId("0"), null);
  assert.equal(normalizeExternalCustomerId(" 0 "), null);
  assert.equal(normalizeExternalCustomerId(null), null);
  assert.equal(normalizeExternalCustomerId(42), "42");
  assert.equal(normalizeExternalCustomerId("customer-42"), "customer-42");
});
