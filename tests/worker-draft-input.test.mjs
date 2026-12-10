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
const isolation = readFileSync(
  new URL("../db/migrations/0023_isolated_draft_input_capability.sql", import.meta.url),
  "utf8"
);
const db = readFileSync(new URL("../src/lib/db.ts", import.meta.url), "utf8");

test("draft-input endpoint requires worker authentication, API allowlist, isolated DB credential, and lease token", () => {
  assert.match(route, /getWorkerAuthorizationStatus\(request\)/);
  assert.match(route, /getWorkerOrganizationScopeStatus\(organizationId\)/);
  assert.match(route, /isDraftInputCapabilityConfigured\(\)/);
  assert.match(route, /withDraftInputCapability\(organizationId/);
  assert.doesNotMatch(route, /withWorker\(organizationId/);
  assert.match(route, /isWorkerUuid\(body\.lease_token\)/);
  assert.match(route, /get_worker_recovery_draft_input\(\$1, \$2, \$3\)/);
  assert.match(route, /status: 409/);
  assert.match(route, /status: 503/);
});

test("draft-input endpoint is read-only and never returns customer contact data", () => {
  assert.doesNotMatch(route, /\b(?:INSERT INTO|UPDATE\s+\w+|DELETE FROM)\b/i);
  assert.match(route, /database_writes: false/);
  assert.match(route, /external_provider_calls: false/);
  assert.match(route, /customer_contact: false/);
  assert.match(route, /customer_contact_pii_returned: false/);
  assert.doesNotMatch(route, /email_normalized|phone_e164|full_name/);
});

test("database projection remains lease-fenced and PII-minimized", () => {
  assert.match(migration, /SECURITY INVOKER/);
  assert.match(migration, /SET search_path = pg_catalog, public/);
  assert.match(migration, /current_setting\('app\.worker', true\)/);
  assert.match(migration, /current_setting\('app\.organization_id', true\)/);
  assert.match(migration, /execution\.lease_token = p_lease_token/);
  assert.match(migration, /execution\.lease_expires_at > now\(\)/);
  assert.match(migration, /step\.lease_token = p_lease_token/);
  assert.match(migration, /cust\.marketing_consent IS NOT DISTINCT FROM 'granted'/);
  assert.match(migration, /cust\.marketing_consent IS DISTINCT FROM 'granted'/);
  assert.match(migration, /customer_contact_suppressions/);
  assert.match(migration, /REVOKE ALL ON FUNCTION .* FROM PUBLIC/);
  assert.doesNotMatch(migration, /email_normalized|phone_e164|full_name/);
  assert.doesNotMatch(migration, /INSERT INTO|UPDATE\s+public\.|DELETE FROM/i);
});

test("draft-input database capability is separately authenticated and database-tenant-scoped", () => {
  assert.ok(db.includes("BIZFLOW_DRAFT_INPUT_DATABASE_URL"));
  assert.ok(db.includes("withDraftInputCapability"));
  assert.ok(db.includes("r.rolcanlogin"));
  assert.ok(db.includes("current_user"));
  assert.ok(db.includes("transactionStarted"));
  assert.ok(db.includes("r.rolbypassrls"));
  assert.ok(db.includes('role.session_user !== "bizflow_draft_input"'));
  assert.ok(isolation.includes("CREATE SCHEMA IF NOT EXISTS worker_private AUTHORIZATION bizflow_draft_input_owner"));
  assert.ok(isolation.includes("SET ROLE bizflow_draft_input_owner"));
  assert.ok(isolation.includes("session_user"));
  assert.ok(isolation.includes("rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolbypassrls"));
  assert.ok(isolation.includes("pg_auth_members"));
  assert.ok(isolation.includes("worker_private.draft_input_role_scopes"));
  assert.ok(isolation.includes("SECURITY DEFINER"));
  assert.ok(isolation.includes("SET search_path = pg_catalog, worker_private"));
  assert.ok(isolation.includes("GRANT EXECUTE ON FUNCTION worker_private.worker_draft_input_scope_allows(uuid) TO bizflow_draft_input_owner"));
  assert.ok(isolation.includes("FOR SELECT TO bizflow_draft_input_owner USING"));
  assert.ok(isolation.includes("AS RESTRICTIVE FOR SELECT TO bizflow_draft_input_owner USING"));
  assert.ok(isolation.includes("GRANT SELECT (id, organization_id, marketing_consent)"));
  assert.ok(isolation.includes("OWNER TO bizflow_draft_input_owner"));
  assert.ok(isolation.includes("GRANT EXECUTE ON FUNCTION public.get_worker_recovery_draft_input"));
  assert.ok(isolation.includes("REVOKE ALL ON"));
  assert.ok(isolation.includes("FROM bizflow_draft_input, bizflow_draft_input_owner"));
  assert.ok(isolation.includes("DROP POLICY IF EXISTS worker_draft_input_read"));
  assert.doesNotMatch(isolation, /GRANT SELECT ON ALL TABLES/i);
  assert.ok(db.includes("FROM pg_auth_members m WHERE m.member = r.oid"));
  assert.ok(db.includes("role.has_role_memberships"));
});
