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

test("paid checkout recovery cancels its pending approval and waiting execution", () => {
  assert.match(webhook, /recovered_opportunity AS/);
  assert.match(webhook, /cancelled_approvals AS/);
  assert.match(webhook, /Checkout converted to a paid order before any outbound action/);
  assert.match(webhook, /CHECKOUT_RECOVERED/);
  assert.match(webhook, /we\.status IN \('waiting_approval', 'succeeded'\)/);
});

test("expired opportunities expire pending approvals and cancel waiting executions", () => {
  for (const source of [webhook, storefront]) {
    assert.match(source, /expired_opportunities AS/);
    assert.match(source, /expires_at <= now\(\)/);
    assert.match(source, /status = 'expired'/);
    assert.match(source, /Recovery opportunity expired before any outbound action/);
    assert.match(source, /OPPORTUNITY_EXPIRED/);
    assert.match(source, /ar\.status IN \('pending', 'approved'\)/);
    assert.match(source, /UPDATE workflow_execution_steps step/);
    assert.match(source, /invalidated_by/);
  }
});

test("recovery lifecycle maintenance is scoped to the authenticated webhook tenant", () => {
  for (const source of [webhook, storefront]) {
    assert.match(source, /await withWebhook\(organizationId/);
    assert.match(source, /WHERE organization_id = \$1/);
  }
});
