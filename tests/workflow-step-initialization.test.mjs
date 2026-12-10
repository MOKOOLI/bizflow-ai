import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const route = readFileSync(
  new URL("../src/app/api/internal/worker/[organizationId]/[executionId]/steps/initialize/route.ts", import.meta.url),
  "utf8"
);

test("step initialization requires a live execution lease and locks the execution row", () => {
  assert.match(route, /getWorkerAuthorizationStatus/);
  assert.match(route, /we\\.lease_token = \\$3/);
  assert.match(route, /we\\.lease_expires_at > clock_timestamp\\(\\)/);
  assert.match(route, /FOR UPDATE OF we/);
  assert.match(route, /isWorkerUuid\\(body\\.lease_token\\)/);
});

test("only allowlisted workflow definitions can seed the step ledger", () => {
  assert.match(route, /isSupportedWorkflowTrigger\\(workflow\\.trigger_type\\)/);
  assert.match(route, /isWorkflowDefinitionV1\\(workflow\\.definition\\)/);
  assert.match(route, /w\\.status = 'active'/);
  assert.match(route, /idempotency_key, status, input_snapshot/);
  assert.match(route, /pending/);
  assert.doesNotMatch(route, /fetch\\(|sendEmail|send_email|provider\\.send/i);
});

test("step initialization uses deterministic keys and is safe to retry", () => {
  assert.match(route, /workflow-step:\\$\\{executionId\\}:\\$\\{step\\.key\\}/);
  assert.match(route, /ON CONFLICT \\(organization_id, workflow_execution_id, step_key\\) DO NOTHING/);
  assert.match(route, /SELECT id, step_key, step_type, status, attempt_count/);
  assert.match(route, /Cache-Control.*no-store/);
});
