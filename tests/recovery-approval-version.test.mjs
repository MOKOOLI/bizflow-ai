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
  new URL("../db/migrations/0021_version_bound_recovery_approvals.sql", import.meta.url),
  "utf8"
);

test("both abandoned-checkout sources bind pending approvals to exact draft versions and hashes", () => {
  for (const route of [webhook, storefront]) {
    assert.match(route, /hashRecoveryDraft\(draft\)/);
    assert.match(route, /draft_version/);
    assert.match(route, /draft_hash: draftHash/);
    assert.match(route, /emailEligible && draft && draftHash/);
    assert.match(route, /channel: "not_configured"/);
    assert.match(route, /send_enabled: false/);
  }
});

test("storefront recovery requires email address and no active email suppression", () => {
  assert.match(storefront, /email_normalized/);
  assert.match(storefront, /channel = 'email' AND lifted_at IS NULL/);
  assert.match(storefront, /consent === "granted" && hasEmailAddress && !emailSuppressed/);
  assert.match(storefront, /schema_version: 1/);
  assert.match(storefront, /request_human_approval/);
});

test("approval revalidates the exact draft version and content while holding the opportunity lock", () => {
  assert.match(actions, /draft_version: number/);
  assert.match(actions, /draft_hash\?: string/);
  assert.match(actions, /hashRecoveryDraft\(currentOpportunity\.draft_message\)/);
  assert.match(actions, /approvalPayload\?\.draft_version !== currentOpportunity\.draft_version/);
  assert.match(actions, /approvalPayload\.draft_hash !== currentDraftHash/);
  assert.match(actions, /approvalPayload\.message !== currentOpportunity\.draft_message/);
  assert.match(actions, /LIMIT 1 FOR UPDATE/);
});

test("rejection can proceed after consent withdrawal while still pending; suppression invalidates the version", () => {
  assert.match(actions, /if \(decision === "approved"\)/);
  assert.match(actions, /decision === "approved" \? "succeeded" : "cancelled"/);
  assert.match(actions, /draft_version = draft_version \+ 1/);
  assert.match(actions, /outbound_enabled: false/);
});

test("migration backfills only matching drafts and cancels unverifiable pending approvals", () => {
  assert.match(migration, /ADD COLUMN IF NOT EXISTS draft_version integer NOT NULL DEFAULT 1/);
  assert.match(migration, /encode\(digest\(opportunity\.draft_message, 'sha256'\), 'hex'\)/);
  assert.match(migration, /ar\.action_payload->>'message' = opportunity\.draft_message/);
  assert.match(migration, /status IN \('pending', 'approved'\)/);
  assert.match(migration, /status = 'cancelled'/);
  assert.match(migration, /DRAFT_VERSION_UNVERIFIED/);
  assert.match(migration, /draft_message = NULL/);
  assert.match(migration, /draft_version = opportunity\.draft_version \+ 1/);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.enforce_recovery_draft_version/);
  assert.match(migration, /NEW\.draft_version <> OLD\.draft_version \+ 1/);
});

test("approval and suppression serialize on customer then opportunity locks", () => {
  const approvalCustomerLock = actions.indexOf("SELECT marketing_consent, email_normalized FROM customers");
  const approvalOpportunityLock = actions.indexOf("SELECT status, draft_message, draft_version");
  const approvalUpdate = actions.indexOf("UPDATE approval_requests");
  const suppressionCustomerLock = actions.indexOf("SELECT id FROM customers WHERE id = $1 AND organization_id = $2 LIMIT 1 FOR UPDATE");
  const suppressionOpportunityUpdate = actions.indexOf("UPDATE revenue_opportunities", suppressionCustomerLock);
  assert.ok(approvalCustomerLock >= 0 && approvalOpportunityLock > approvalCustomerLock);
  assert.match(actions.slice(approvalOpportunityLock, approvalUpdate), /LIMIT 1 FOR UPDATE/);
  assert.ok(approvalUpdate > approvalOpportunityLock);
  assert.ok(suppressionCustomerLock >= 0);
  assert.ok(suppressionOpportunityUpdate > suppressionCustomerLock);
  assert.ok(actions.includes("WHERE id = $4 AND organization_id = $5 AND status = 'pending'"));
  assert.ok(actions.includes("draft_version = draft_version + 1"));
});
