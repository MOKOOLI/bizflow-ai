import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const route = readFileSync(
  new URL("../src/app/api/internal/worker/[organizationId]/claim/route.ts", import.meta.url),
  "utf8"
);
const migration = readFileSync(
  new URL("../db/migrations/0016_workflow_worker_leases.sql", import.meta.url),
  "utf8"
);
const db = readFileSync(new URL("../src/lib/db.ts", import.meta.url), "utf8");
const auth = readFileSync(new URL("../src/lib/worker-auth.ts", import.meta.url), "utf8");

test("worker claim delegates secret authentication and tenant identity validation to shared helpers", () => {
  assert.match(route, /getWorkerAuthorizationStatus\(request\)/);
  assert.match(route, /getWorkerOrganizationScopeStatus\(organizationId\)/);
  assert.match(route, /isWorkerUuid\(organizationId\)/);
  assert.match(route, /status: 401/);
  assert.match(route, /status: 503/);
  assert.match(route, /status: 403/);
  assert.match(auth, /BIZFLOW_WORKER_SECRET/);
  assert.match(auth, /timingSafeEqual/);
  assert.match(auth, /configuredSecret.length < 32/);
  assert.match(auth, /BIZFLOW_WORKER_ALLOWED_ORGANIZATIONS/);
});

test("worker claims are tenant-scoped, atomic, bounded, and recover expired leases", () => {
  assert.match(route, /withWorker\(organizationId/);
  assert.match(route, /we\.organization_id = \$1/);
  assert.match(route, /FOR UPDATE OF we SKIP LOCKED/);
  assert.match(route, /LIMIT 10/);
  assert.match(route, /lease_expires_at <= clock_timestamp\(\)/);
  assert.match(route, /interval '5 minutes'/);
  assert.match(route, /we\.attempt_count < we\.max_attempts/);
  assert.match(route, /w\.status = 'active'/);
  assert.doesNotMatch(route, /waiting_approval.*\|\|.*queued/s);
});

test("worker lease schema adds bounded retries and claim indexes without changing tenant RLS", () => {
  assert.match(migration, /ADD COLUMN IF NOT EXISTS lease_token uuid/);
  assert.match(migration, /next_attempt_at timestamptz NOT NULL DEFAULT now\(\)/);
  assert.match(migration, /max_attempts BETWEEN 1 AND 10/);
  assert.match(migration, /status = 'running' AND lease_expires_at IS NULL/);
  assert.match(migration, /workflow_executions_claim_idx/);
  assert.match(migration, /workflow_executions_expired_lease_idx/);
  assert.match(db, /export async function withWorker/);
});

test("worker claim requires an explicit, valid organization allowlist", () => {
  assert.match(route, /getWorkerOrganizationScopeStatus\(organizationId\)/);
  assert.match(route, /status: 403/);
  assert.match(route, /status: 503/);
  assert.match(auth, /configured\.split\(","\)/);
  assert.match(auth, /allowedOrganizations\.some\(\(value\) => !isWorkerUuid\(value\)\)/);
  assert.match(auth, /"forbidden"/);
});
