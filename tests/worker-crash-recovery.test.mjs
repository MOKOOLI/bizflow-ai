import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const claim = readFileSync(
  new URL("../src/app/api/internal/worker/[organizationId]/claim/route.ts", import.meta.url),
  "utf8"
);
const root = new URL("../src/app/api/internal/worker/[organizationId]/[executionId]/", import.meta.url);
const start = readFileSync(new URL("steps/[stepId]/start/route.ts", root), "utf8");
const complete = readFileSync(new URL("steps/[stepId]/complete/route.ts", root), "utf8");
const integration = readFileSync(new URL("./postgres-rls.integration.sql", import.meta.url), "utf8");

test("expired running executions can be reclaimed under a fresh lease", () => {
  assert.match(claim, /we\.status = 'running' AND we\.lease_expires_at <= clock_timestamp\(\)/);
  assert.match(claim, /lease_token = gen_random_uuid\(\)/);
  assert.match(claim, /lease_expires_at = clock_timestamp\(\) \+ interval '5 minutes'/);
  assert.match(claim, /FOR UPDATE OF we SKIP LOCKED/);
});

test("a replacement lease can resume a step left running by the previous lease", () => {
  assert.match(start, /\["pending", "failed", "running"\]\.includes\(step\.status\)/);
  assert.match(start, /step\.status === "running" && step\.lease_token === body\.lease_token/);
  assert.match(start, /lease_token IS DISTINCT FROM \$4/);
  assert.match(start, /attempt_count = attempt_count \+ 1/);
  assert.match(start, /attempt_count < max_attempts/);
});

test("old workers cannot complete recovered work, while the current lease can", () => {
  assert.match(complete, /status = 'running' AND lease_token = \$4/);
  assert.match(integration, /stale worker completed a recovered step/);
  assert.match(integration, /current worker could not complete recovered step/);
  assert.match(integration, /successful step was replayed after crash/);
});

test("PostgreSQL integration rejects duplicate same-lease starts and expired-worker completion", () => {
  assert.match(integration, /duplicate start under the same lease was accepted/);
  assert.match(integration, /expired worker completed a step/);
  assert.match(integration, /lease_expires_at > now\(\)/);
});

test("PostgreSQL integration simulates crash recovery without replaying successful steps", () => {
  assert.match(integration, /Simulate a worker crash/);
  assert.match(integration, /lease_expires_at = now\(\) - interval '1 minute'/);
  assert.match(integration, /status = 'succeeded', attempt_count = 1/);
  assert.match(integration, /unfinished step was not recovered/);
  assert.match(integration, /attempt_count = attempt_count \+ 1/);
});
