import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const claim = read("../src/app/api/internal/worker/[organizationId]/claim/route.ts");
const initialize = read("../src/app/api/internal/worker/[organizationId]/[executionId]/steps/initialize/route.ts");
const start = read("../src/app/api/internal/worker/[organizationId]/[executionId]/steps/[stepId]/start/route.ts");
const complete = read("../src/app/api/internal/worker/[organizationId]/[executionId]/steps/[stepId]/complete/route.ts");
const fail = read("../src/app/api/internal/worker/[organizationId]/[executionId]/steps/[stepId]/fail/route.ts");
const heartbeat = read("../src/app/api/internal/worker/[organizationId]/[executionId]/heartbeat/route.ts");
const ledger = read("../db/migrations/0018_workflow_execution_steps.sql");
const fencing = read("../db/migrations/0019_workflow_step_fencing.sql");

test("concurrent workers cannot claim the same execution row", () => {
  assert.match(claim, /FOR UPDATE OF we SKIP LOCKED/);
  assert.match(claim, /SET status = 'running'/);
  assert.match(claim, /lease_token = gen_random_uuid\(\)/);
  assert.match(claim, /lease_expires_at = clock_timestamp\(\) \+ interval '5 minutes'/);
});

test("step initialization is serialized by the current unexpired execution lease", () => {
  assert.match(initialize, /FOR UPDATE OF we/);
  assert.match(initialize, /we\.lease_token = \$3/);
  assert.match(initialize, /we\.lease_expires_at > clock_timestamp\(\)/);
  assert.match(initialize, /ON CONFLICT \(organization_id, workflow_execution_id, step_key\) DO NOTHING/);
});

test("stale lease tokens cannot start, complete, or fail a step", () => {
  for (const route of [start, complete, fail]) {
    assert.match(route, /(?:we\.)?status = 'running' AND (?:we\.)?lease_token = \$3/);
    assert.match(route, /lease_expires_at > clock_timestamp\(\)/);
    assert.match(route, /FOR UPDATE/);
  }
  assert.match(start, /status <> 'running' OR lease_token IS DISTINCT FROM \$4/);
  assert.match(complete, /status = 'running' AND lease_token = \$4/);
  assert.match(fail, /status = 'running' AND lease_token = \$6/);
});

test("database constraints make step identity and idempotency unique per tenant", () => {
  assert.match(ledger, /UNIQUE \(organization_id, workflow_execution_id, step_key\)/);
  assert.match(ledger, /UNIQUE \(organization_id, idempotency_key\)/);
  assert.match(fencing, /lease_token uuid/);
  assert.match(fencing, /max_attempts BETWEEN 1 AND 10/);
});


test("worker lease validity uses wall-clock time, including the final mutation fence", () => {
  assert.match(claim, /lease_expires_at = clock_timestamp\(\)/);
  assert.match(initialize, /lease_expires_at > clock_timestamp\(\)/);
  for (const route of [heartbeat, start, complete, fail]) {
    assert.match(route, /lease_expires_at > clock_timestamp\(\)/);
  }
  for (const route of [start, complete, fail]) {
    assert.match(route, /live\.lease_expires_at > clock_timestamp\(\)/);
  }
});
