import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const webhook = readFileSync(
  new URL("../src/app/api/webhooks/commerce/[organizationId]/[connectionId]/route.ts", import.meta.url),
  "utf8"
);
const migration = readFileSync(
  new URL("../db/migrations/0015_customer_contact_suppression.sql", import.meta.url),
  "utf8"
);

test("email recovery drafts require recorded consent, an address, and no active suppression", () => {
  assert.match(webhook, /consent === "granted" && hasEmailAddress && !emailSuppressed/);
  assert.match(webhook, /channel = 'email' AND lifted_at IS NULL/);
  assert.match(webhook, /email_normalized FROM customers/);
  assert.match(webhook, /emailEligible \? "approval_pending" : "consent_required"/);
});

test("contact suppression is tenant-scoped and channel-specific", () => {
  assert.match(migration, /FOREIGN KEY \(customer_id, organization_id\)/);
  assert.match(migration, /channel IN \('email', 'sms', 'whatsapp'\)/);
  assert.match(migration, /WHERE lifted_at IS NULL/);
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /FORCE ROW LEVEL SECURITY/);
  assert.match(migration, /current_setting\('app.organization_id', true\)/);
  assert.match(migration, /current_setting\('app.webhook', true\) = 'true'/);
});

const actions = readFileSync(
  new URL("../src/app/opportunities/actions.ts", import.meta.url),
  "utf8"
);
const opportunityPage = readFileSync(
  new URL("../src/app/opportunities/page.tsx", import.meta.url),
  "utf8"
);

test("workspace operators can suppress email and cancel outstanding recovery approvals", () => {
  assert.match(actions, /customer\.email_suppressed/);
  assert.match(actions, /CONTACT_SUPPRESSED/);
  assert.match(actions, /status = 'cancelled'/);
  assert.match(actions, /status IN \('pending', 'approved'\)/);
  assert.match(actions, /we\.status IN \('waiting_approval', 'succeeded'\)/);
  assert.match(actions, /draft_version = draft_version \+ 1/);
  assert.match(actions, /UPDATE workflow_execution_steps step/);
  assert.match(actions, /invalidated_by/);
  assert.match(actions, /\["owner", "admin", "operator"\]/);
  assert.match(opportunityPage, /Suppress email contact/);
  assert.match(opportunityPage, /email_suppressed/);
});

test("approval revalidates consent and suppression while serializing with suppression updates", () => {
  assert.match(actions, /SELECT marketing_consent, email_normalized FROM customers[\s\S]*FOR UPDATE/);
  assert.match(actions, /channel = 'email' AND lifted_at IS NULL/);
  assert.match(actions, /Email recovery cannot be approved without recorded consent/);
  assert.match(actions, /Email recovery is blocked because this customer has opted out/);
  assert.match(actions, /status !== "approval_pending"/);
  assert.match(actions, /LIMIT 1 FOR UPDATE/);
});
