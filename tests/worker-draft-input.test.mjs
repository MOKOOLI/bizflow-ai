import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const route = readFileSync(
  new URL("../src/app/api/internal/worker/[organizationId]/[executionId]/draft-input/route.ts", import.meta.url),
  "utf8"
);
const migration = readFileSync(
  new URL("../db/migrations/0020_worker_recovery_draft_input.sql", import.meta.url),
  "utf8"
);

test("draft-input endpoint requires worker authentication, organization scope, and a lease token", () => {
  assert.match(route, /getWorkerAuthorizationStatus\(request\)/);
  assert.match(route, /getWorkerOrganizationScopeStatus\(organizationId\)/);
  assert.match(route, /withWorker\(organizationId/);
  assert.match(route, /isWorkerUuid\(body\.lease_token\)/);
  assert.match(route, /get_worker_recovery_draft_input\(\$1, \$2, \$3\)/);
  assert.match(route, /status: 409/);
});

test("draft-input endpoint is read-only and never returns customer contact data", () => {
  assert.doesNotMatch(route, /\b(?:INSERT INTO|UPDATE\s+\w+|DELETE FROM)\b/i);
  assert.match(route, /database_writes: false/);
  assert.match(route, /external_provider_calls: false/);
  assert.match(route, /customer_contact: false/);
  assert.match(route, /customer_contact_pii_returned: false/);
  assert.doesNotMatch(route, /email_normalized|phone_e164|full_name/);
});

test("database projection is security-definer, tenant-bound, lease-fenced, and PII-minimized", () => {
  assert.match(migration, /SECURITY INVOKER/);
  assert.match(migration, /SET search_path = pg_catalog, public/);
  assert.match(migration, /current_setting\('app\.worker', true\)/);
  assert.match(migration, /current_setting\('app\.organization_id', true\)/);
  assert.match(migration, /execution\.lease_token = p_lease_token/);
  assert.match(migration, /execution\.lease_expires_at > now\(\)/);
  assert.match(migration, /step\.lease_token = p_lease_token/);
  assert.match(migration, /cust\.marketing_consent = 'granted'/);
  assert.match(migration, /customer_contact_suppressions/);
  assert.match(migration, /REVOKE ALL ON FUNCTION .* FROM PUBLIC/);
  assert.match(migration, /CREATE POLICY worker_draft_input_read ON public.%I FOR SELECT USING/);
  assert.match(migration, /app.worker_draft_input/);
  assert.doesNotMatch(migration, /email_normalized|phone_e164|full_name/);
  assert.doesNotMatch(migration, /INSERT INTO|UPDATE\s+public\.|DELETE FROM/i);
});
