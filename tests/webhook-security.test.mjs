import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import test from "node:test";
import { stripSensitiveWebhookFields } from "../src/lib/integrations/webhook-payload.ts";
import { verifyWebhookSignature } from "../src/lib/integrations/crypto.ts";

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

test("supports WooCommerce base64 HMAC signatures over the exact raw body", () => {
  const secret = "test-webhook-secret";
  const rawBody = '{"id":842,"status":"processing"}';
  const signature = createHmac("sha256", secret).update(rawBody, "utf8").digest("base64");

  assert.equal(verifyWebhookSignature(secret, rawBody, signature), true);
  assert.equal(verifyWebhookSignature(secret, rawBody + " ", signature), false);
  assert.equal(verifyWebhookSignature(secret, rawBody, "not-a-signature"), false);
});
