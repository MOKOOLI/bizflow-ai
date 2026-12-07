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
  assert.ok(migration.includes("CREATE TABLE IF NOT EXISTS workflow_execution_steps"));
  assert.ok(migration.includes("FOREIGN KEY (workflow_execution_id, organization_id)"));
  assert.ok(migration.includes("UNIQUE (organization_id, workflow_execution_id, step_key)"));
  assert.ok(migration.includes("UNIQUE (organization_id, idempotency_key)"));
  assert.ok(migration.includes("CHECK (attempt_count >= 0)"));
  assert.ok(migration.includes("status IN ('pending', 'running', 'waiting_approval', 'succeeded', 'failed', 'skipped', 'cancelled')"));
});

test("worker RLS is restricted to worker context or tenant membership", () => {
  assert.ok(migration.includes("ENABLE ROW LEVEL SECURITY"));
  assert.ok(migration.includes("FORCE ROW LEVEL SECURITY"));
  assert.ok(migration.includes("current_setting('app.worker', true) = 'true'"));
  assert.ok(migration.includes("organization_memberships m"));
  assert.ok(!migration.includes("app.webhook"));
  assert.ok(db.includes("workflow_execution_steps after"));
});

test("rollout documentation preserves disabled execution and explicit migration gates", () => {
  for (const migrationName of [
    "0015_customer_contact_suppression.sql",
    "0016_workflow_worker_leases.sql",
    "0017_worker_rls_scope.sql",
    "0018_workflow_execution_steps.sql",
    "0019_workflow_step_fencing.sql"
  ]) {
    assert.ok(rollout.includes(migrationName), `missing migration reference: ${migrationName}`);
  }
  assert.ok(rollout.includes("strictly validated workflow definition"));
  assert.ok(rollout.includes("do not execute workflow actions"));
  assert.ok(rollout.includes("must remain disabled"));
  assert.ok(rollout.includes("Repository changes alone do not mean production is migrated or the worker is running"));
});
