import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const migration = readFileSync(new URL("../db/migrations/0016_workflow_execution_leases.sql", import.meta.url), "utf8");
const guide = readFileSync(new URL("../docs/workflow-worker.md", import.meta.url), "utf8");

test("workflow lease migration adds bounded lease metadata without changing tenant RLS", () => {
  assert.match(migration, /ADD COLUMN IF NOT EXISTS lease_token uuid/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS lease_expires_at timestamptz/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS max_attempts smallint NOT NULL DEFAULT 5/);
  assert.match(migration, /CHECK \(max_attempts BETWEEN 1 AND 10\)/);
  assert.match(migration, /workflow_executions_due_queue_idx/);
  assert.match(migration, /workflow_executions_expired_lease_idx/);
  assert.doesNotMatch(migration, /DISABLE ROW LEVEL SECURITY|BYPASSRLS|CREATE POLICY/i);
});

test("worker contract requires tenant isolation, lease fencing, bounded retries, and approval gates", () => {
  assert.match(guide, /Every query must include `organization_id`/);
  assert.match(guide, /FOR UPDATE SKIP LOCKED/);
  assert.match(guide, /current lease token/);
  assert.match(guide, /max_attempts/);
  assert.match(guide, /waiting_approval` is never claimable/);
  assert.match(guide, /No worker may send email, SMS, or WhatsApp/);
  assert.match(guide, /No database migration is applied/);
});
