import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const webhook = readFileSync(
  new URL("../src/app/api/webhooks/commerce/[organizationId]/[connectionId]/route.ts", import.meta.url),
  "utf8"
);
const storefront = readFileSync(
  new URL("../src/app/api/storefront/[organizationId]/[connectionId]/events/route.ts", import.meta.url),
  "utf8"
);
const actions = readFileSync(new URL("../src/app/opportunities/actions.ts", import.meta.url), "utf8");
const migration = readFileSync(
  new URL("../db/migrations/0022_recovery_approval_step_ledger.sql", import.meta.url),
  "utf8"
);

test("signed webhook and storefront ingress create a durable preparation and human-approval step", () => {
  for (const [route, preparedBy] of [
    [webhook, "signed_commerce_webhook"],
    [storefront, "storefront_sdk"]
  ]) {
    assert.match(route, /INSERT INTO workflow_execution_steps/);
    assert.match(route, /'prepare_recovery_draft', 'prepare_recovery_draft'/);
    assert.match(route, /'succeeded', 1/);
    assert.match(route, /'request_human_approval', 'request_human_approval'/);
    assert.match(route, /'waiting_approval', 0/);
    assert.match(route, new RegExp(`prepared_by: "${preparedBy}"`));
    assert.match(route, /outbound_enabled: false/);
  }
});

test("human decisions transition the approval ledger before completing the execution", () => {
  assert.match(actions, /UPDATE workflow_execution_steps[\s\S]*step_key = 'request_human_approval'[\s\S]*status = 'waiting_approval'/);
  assert.match(actions, /approvalStep\.rowCount !== 1/);
  assert.match(actions, /decision === "approved" \? "succeeded" : "cancelled"/);
  assert.match(actions, /completedExecution\.rowCount !== 1/);
  assert.match(actions, /outbound_enabled: false/);
});

test("expiry, paid conversion, and suppression cancel waiting or already-approved step rows", () => {
  for (const source of [webhook, storefront, actions]) {
    if (!source.includes("OPPORTUNITY_EXPIRED") &&
        !source.includes("CHECKOUT_RECOVERED") &&
        !source.includes("CONTACT_SUPPRESSED")) continue;
    assert.match(source, /UPDATE workflow_execution_steps step/);
    assert.match(source, /step\.status IN \('waiting_approval', 'succeeded'\)/);
    assert.match(source, /invalidated_by/);
  }
});

test("migration normalizes legacy definitions and backfills both approval steps", () => {
  assert.match(migration, /UPDATE workflows[\s\S]*abandoned_checkout_recovery/);
  assert.match(migration, /INSERT INTO workflow_execution_steps/);
  assert.match(migration, /'prepare_recovery_draft'/);
  assert.match(migration, /'request_human_approval'/);
  assert.match(migration, /'waiting_approval'/);
  assert.match(migration, /'succeeded'/);
  assert.match(migration, /status = 'succeeded'/);
});

test("webhook receives insert-only ledger access, not general step-table access", () => {
  assert.match(migration, /CREATE POLICY webhook_step_insert ON workflow_execution_steps/);
  assert.match(migration, /FOR INSERT/);
  assert.match(migration, /current_setting\('app\.webhook', true\) = 'true'/);
  assert.doesNotMatch(migration, /CREATE POLICY webhook_step_insert ON workflow_execution_steps[\s\S]*FOR ALL/);
});
