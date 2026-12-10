import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const workerRoot = new URL("../src/app/api/internal/worker/", import.meta.url);
const claim = readFileSync(new URL("[organizationId]/claim/route.ts", workerRoot), "utf8");
const root = new URL("../src/app/api/internal/worker/[organizationId]/[executionId]/", import.meta.url);
const heartbeat = readFileSync(new URL("heartbeat/route.ts", root), "utf8");
const complete = readFileSync(new URL("complete/route.ts", root), "utf8");
const fail = readFileSync(new URL("fail/route.ts", root), "utf8");
const auth = readFileSync(new URL("../src/lib/worker-auth.ts", import.meta.url), "utf8");

test("claim and all worker lifecycle operations share strong secret authentication and tenant-scoped transactions", () => {
  for (const route of [claim, heartbeat, complete, fail]) {
    assert.match(route, /getWorkerAuthorizationStatus\(request\)/);
    assert.match(route, /getWorkerOrganizationScopeStatus\(organizationId\)/);
    assert.match(route, /withWorker\(organizationId/);
    assert.match(route, /status: 401/);
    assert.match(route, /status: 403/);
    assert.match(route, /status: 503/);
  }
  assert.match(claim, /isWorkerUuid\(organizationId\)/);
  assert.doesNotMatch(claim, /createHash|timingSafeEqual|function isAuthorized/);
  assert.match(auth, /BIZFLOW_WORKER_SECRET/);
  assert.match(auth, /timingSafeEqual/);
  assert.match(auth, /configuredSecret.length < 32/);
});

test("all lease lifecycle operations remain tenant-scoped and fenced by current unexpired token", () => {
  for (const route of [heartbeat, complete, fail]) {
    assert.match(route, /organization_id = \$1/);
    assert.match(route, /lease_token = \$3/);
    assert.match(route, /lease_expires_at > clock_timestamp\(\)/);
    assert.match(route, /status: 409/);
    assert.match(route, /Cache-Control.*no-store/);
    assert.match(route, /Array\.isArray\(body\)/);
  }
});

test("claim recovers only due queued/failed work or expired running leases", () => {
  assert.match(claim, /FOR UPDATE OF we SKIP LOCKED/);
  assert.match(claim, /we\.status IN \('queued', 'failed'\)/);
  assert.match(claim, /we\.status = 'running' AND we\.lease_expires_at <= clock_timestamp\(\)/);
  assert.match(claim, /attempt_count < we\.max_attempts/);
  assert.match(claim, /w\.status = 'active'/);
  assert.match(claim, /lease_token = gen_random_uuid\(\)/);
  assert.match(claim, /lease_expires_at = clock_timestamp\(\) \+ interval '5 minutes'/);
  assert.match(claim, /status IN \('queued', 'failed', 'running'\)/);
  assert.match(claim, /error_code = 'MAX_ATTEMPTS_EXCEEDED'/);
});

test("heartbeat only extends a currently owned, unexpired running lease", () => {
  assert.match(heartbeat, /SET lease_expires_at = clock_timestamp\(\) \+ interval '5 minutes'/);
  assert.match(heartbeat, /status = 'running'/);
  assert.match(heartbeat, /lease_expires_at > clock_timestamp\(\)/);
});

test("completion is fenced by the current lease and clears lease metadata", () => {
  assert.match(complete, /SET status = 'succeeded'/);
  assert.match(complete, /finished_at = clock_timestamp\(\)/);
  assert.match(complete, /lease_token = NULL/);
  assert.match(complete, /lease_expires_at = NULL/);
});

test("failure uses allowlisted codes, bounded exponential retry, and terminal attempt limits", () => {
  assert.match(fail, /ALLOWED_ERROR_CODES/);
  assert.match(fail, /attempt_count >= max_attempts/);
  assert.match(fail, /power\(2, GREATEST\(attempt_count - 1, 0\)\)/);
  assert.match(fail, /LEAST\(60 \* power/);
  assert.match(fail, /3600/);
  assert.match(fail, /lease_token = NULL/);
  assert.match(fail, /lease_expires_at = NULL/);
  assert.doesNotMatch(fail, /body\.error_message/);
});

test("every execution-scoped worker endpoint enforces the process organization allowlist", () => {
  const routes = [
    "[organizationId]/[executionId]/dry-run/route.ts",
    "[organizationId]/[executionId]/steps/initialize/route.ts",
    "[organizationId]/[executionId]/steps/[stepId]/start/route.ts",
    "[organizationId]/[executionId]/steps/[stepId]/complete/route.ts",
    "[organizationId]/[executionId]/steps/[stepId]/fail/route.ts"
  ].map((path) => readFileSync(new URL(path, workerRoot), "utf8"));
  for (const route of routes) {
    assert.match(route, /getWorkerOrganizationScopeStatus\(organizationId\)/);
    assert.match(route, /status: 403/);
    assert.match(route, /status: 503/);
  }
});
