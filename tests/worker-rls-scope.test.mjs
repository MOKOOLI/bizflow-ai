import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const root = new URL("../", import.meta.url);
const db = readFileSync(new URL("src/lib/db.ts", root), "utf8");
const migration = readFileSync(new URL("db/migrations/0017_worker_rls_scope.sql", root), "utf8");
const routes = [
  "src/app/api/internal/worker/[organizationId]/claim/route.ts",
  "src/app/api/internal/worker/[organizationId]/[executionId]/heartbeat/route.ts",
  "src/app/api/internal/worker/[organizationId]/[executionId]/complete/route.ts",
  "src/app/api/internal/worker/[organizationId]/[executionId]/fail/route.ts"
].map((path) => readFileSync(new URL(path, root), "utf8"));

test("worker transaction sets a distinct transaction-local RLS context", () => {
  assert.match(db, /export async function withWorker/);
  assert.match(db, /set_config\('app\.worker', 'true', true\)/);
  assert.doesNotMatch(db.slice(db.indexOf("export async function withWorker")), /set_config\('app\.webhook'/);
});

test("every internal worker route uses the restricted worker context", () => {
  for (const route of routes) {
    assert.match(route, /withWorker\(organizationId/);
    assert.doesNotMatch(route, /withWebhook\(/);
  }
});

test("worker RLS grants only workflow definition and execution table policies", () => {
  assert.match(migration, /DROP POLICY IF EXISTS tenant_isolation ON workflows/);
  assert.match(migration, /DROP POLICY IF EXISTS tenant_isolation ON workflow_executions/);
  assert.match(migration, /current_setting\('app\.worker', true\) = 'true'/);
  assert.doesNotMatch(migration, /ON customers|ON store_connections|ON commerce_events|ON approval_requests|ON audit_logs/);
  assert.match(migration, /app\.organization_id/);
});


test("all worker routes fail closed unless their organization is explicitly allowlisted", () => {
  const workerRoot = new URL("src/app/api/internal/worker/", root);
  const routePaths = [
    "[organizationId]/claim/route.ts",
    "[organizationId]/[executionId]/heartbeat/route.ts",
    "[organizationId]/[executionId]/complete/route.ts",
    "[organizationId]/[executionId]/fail/route.ts",
    "[organizationId]/[executionId]/dry-run/route.ts",
    "[organizationId]/[executionId]/steps/initialize/route.ts",
    "[organizationId]/[executionId]/steps/[stepId]/start/route.ts",
    "[organizationId]/[executionId]/steps/[stepId]/complete/route.ts",
    "[organizationId]/[executionId]/steps/[stepId]/fail/route.ts"
  ];
  for (const path of routePaths) {
    const route = readFileSync(new URL(path, workerRoot), "utf8");
    assert.match(route, /getWorkerOrganizationScopeStatus\(organizationId\)/, path);
    assert.match(route, /status: 403/, path);
    assert.match(route, /status: 503/, path);
  }
});
