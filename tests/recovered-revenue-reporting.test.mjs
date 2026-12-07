import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

test("recovered revenue is calculated from linked paid orders, not checkout estimates", () => {
  const page = readFileSync(
    new URL("../src/app/opportunities/page.tsx", import.meta.url),
    "utf8"
  );
  assert.match(page, /JOIN commerce_orders co/);
  assert.match(page, /co\.total_amount/);
  assert.match(page, /lower\(co\.order_status\) IN \('processing', 'completed'\)/);
  assert.match(page, /co\.id = o\.recovered_order_id/);
  assert.match(page, /o\.status = 'recovered'/);
  assert.match(page, /Refunded, cancelled, pending, and on-hold orders are excluded/);
});

test("recovered opportunity count excludes orders that are no longer paid", () => {
  const page = readFileSync(
    new URL("../src/app/opportunities/page.tsx", import.meta.url),
    "utf8"
  );
  assert.match(page, /count\(DISTINCT o\.recovered_order_id\) FILTER \([\s\S]*?o\.status = 'recovered'[\s\S]*?lower\(co\.order_status\) IN \('processing', 'completed'\)/);
});


test("revenue totals deduplicate linked orders before summing paid amounts", () => {
  const page = readFileSync(
    new URL("../src/app/opportunities/page.tsx", import.meta.url),
    "utf8"
  );
  assert.match(page, /WITH paid_attributed_orders AS/);
  assert.match(page, /SELECT DISTINCT co\.id, co\.currency, co\.total_amount/);
});
