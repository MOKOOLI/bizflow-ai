import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const migration = readFileSync(
  new URL("../db/migrations/0018_workflow_execution_steps.sql", import.meta.url),
  "utf8"
);
const db = readFileSync(new URL("../src/lib/db.ts", import.meta.url), "utf8");
const rollout = readFileSync(new URL("../docs/WORKER_ROLLOUT.md", import.meta.url), "utf8");

test("workflow step ledger is tenant-bound and idempotent", () => {
  assert.match(migration, /CREATE TABLE IF NOT EXISTS workflow_execution_steps/);
  assert.match(migration, /FOREIGN KEY \\(workflow_execution_id, organization_id\\)/);
  assert.match(migration, /UNIQUE \\(organization_id, workflow_execution_id, step_key\\)/);
  assert.match(migration, /UNIQUE \\(organization_id, idempotency_key\\)/);
  assert.match(migration, /CHECK \\(attempt_count >= 0\\)/);
  assert.match(migration, /status IN \\('pending', 'running', 'waiting_approval', 'succeeded', 'failed', 'skipped', 'cancelled'\\)/);
});

test("worker RLS is restricted to worker context or tenant membership", () => {
  assert.match(migration, /ENABLE ROW LEVEL SECURITY/);
  assert.match(migration, /FORCE ROW LEVEL SECURITY/);
  assert.match(migration, /current_setting\\('app.worker', true\\) = 'true'/);
  assert.match(migration, /organization_memberships m/);
  assert.doesNotMatch(migration, /app\\.webhook/);
  assert.match(db, /workflow_execution_steps after/);
});

test("rollout documentation preserves disabled execution and explicit migration gates", () => {
  assert.match(rollout, /0015_customer_contact_suppression\\.sql/);
  assert.match(rollout, /0016_workflow_worker_leases\\.sql/);
  assert.match(rollout, /0017_worker_rls_scope\\.sql/);
  assert.match(rollout, /0018_workflow_execution_steps\\.sql/);
  assert.match(rollout, /strictly validated workflow definition/);
  assert.match(rollout, /do not execute workflow actions/i);
  assert.match(rollout, /must remain disabled/);
  assert.match(rollout, /does not mean production is migrated or the worker is running/);
});
