import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { isPaidCommerceOrderStatus } from "../src/lib/integrations/order-status.ts";

test("only payment-confirmed WooCommerce order states qualify as recovered revenue", () => {
  assert.equal(isPaidCommerceOrderStatus("processing"), true);
  assert.equal(isPaidCommerceOrderStatus("completed"), true);
  for (const status of ["pending", "on-hold", "failed", "cancelled", "refunded", "checkout-draft", "", null, undefined, 1]) {
    assert.equal(isPaidCommerceOrderStatus(status), false, String(status));
  }
  assert.equal(isPaidCommerceOrderStatus(" PROCESSING "), true);
});

test("order normalization remains separate from paid-order recovery attribution", () => {
  const route = readFileSync(
    new URL("../src/app/api/webhooks/commerce/[organizationId]/[connectionId]/route.ts", import.meta.url),
    "utf8"
  );
  assert.match(route, /if \(inserted\.rows\[0\] && eventType\.toLowerCase\(\)\.includes\("order"\)\)/);
  assert.match(route, /if \(customerId && isPaidCommerceOrderStatus\(orderStatus\)\)/);
  assert.match(route, /order_status, currency, total_amount/);
});
