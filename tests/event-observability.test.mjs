import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const page = readFileSync(
  new URL("../src/app/events/page.tsx", import.meta.url),
  "utf8"
);

test("event ledger reports live tenant-scoped webhook health metrics", () => {
  assert.match(page, /withTenant\(account\.id, account\.primary_organization_id/);
  assert.match(page, /count\(\*\) FILTER \(WHERE status = 'active'\)/);
  assert.match(page, /sum\(invalid_signature_count\)/);
  assert.match(page, /sum\(duplicate_delivery_count\)/);
  assert.match(page, /max\(last_invalid_signature_at\)/);
  assert.match(page, /max\(last_duplicate_delivery_at\)/);
  assert.match(page, /data\.health\.active_sources/);
  assert.match(page, /data\.health\.invalid_signatures/);
  assert.match(page, /data\.health\.duplicate_deliveries/);
  assert.doesNotMatch(page, /Ingestion live|Signature checked/);
});

test("event ledger keeps the recent event list tenant-scoped and bounded", () => {
  assert.match(page, /FROM commerce_events e[\s\S]*JOIN store_connections s/);
  assert.match(page, /ORDER BY e\.received_at DESC[\s\S]*LIMIT 100/);
});
