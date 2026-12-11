import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

test("webhook revocation is tenant-scoped, owner/admin-only, and auditable", () => {
  const route = readFileSync(
    new URL("../src/app/api/integrations/webhooks/[connectionId]/route.ts", import.meta.url),
    "utf8"
  );
  const schema = readFileSync(
    new URL("../db/migrations/0001_initial_schema.sql", import.meta.url),
    "utf8"
  );

  assert.match(route, /request\.headers\.get\(["']origin["']\)/);
  assert.match(route, /if \(!requestOrigin \|\| requestOrigin !== appOrigin\)/);
  assert.match(route, /if \(!uuid\.test\(connectionId\)\)/);
  assert.ok(route.indexOf("Invalid request origin") < route.indexOf("auth.getSession()"));
  assert.ok(route.indexOf("Connection not found") < route.indexOf("auth.getSession()"));
  assert.match(route, /auth\.getSession\(\)/);
  assert.match(route, /\["owner", "admin"\]/);
  assert.match(route, /organization_id = \$2/);
  assert.match(route, /provider = 'custom_webhook'/);
  assert.match(route, /SET status = 'revoked'/);
  assert.match(route, /credential_ciphertext = NULL/);
  assert.match(route, /credential_key_version = NULL/);
  assert.match(route, /tracking_token_hash = NULL/);
  assert.match(route, /allowed_origins = '\{\}'/);
  assert.match(route, /INSERT INTO audit_logs/);
  assert.match(route, /commerce_webhook\.revoked/);
  // Only a first successful state transition may create the success audit event.
  assert.match(route, /AND status <> 'revoked'/);
  assert.match(route, /if \(updated\.rowCount === 1\)/);
  const firstTransition = route.indexOf("if (updated.rowCount === 1)");
  const auditInsert = route.indexOf("INSERT INTO audit_logs");
  assert.ok(firstTransition !== -1 && auditInsert > firstTransition);
  assert.ok(auditInsert > firstTransition);
  assert.match(
    route.slice(auditInsert),
    /return \{ forbidden: false as const, revoked: true \}/
  );
  // Repeated revocation must report the existing revoked state without another audit insert.
  assert.match(route, /SELECT status FROM store_connections WHERE id = \$1 AND organization_id = \$2/);
  assert.match(route, /existing\.rows\[0\]\?\.status === "revoked"/);
  const existingStateBranch = route.slice(route.indexOf("const existing ="));
  assert.ok(!existingStateBranch.includes("INSERT INTO audit_logs"));
  assert.match(route, /if \(!session\?\.user\?\.id\)/);
  assert.match(route, /Authentication required/);
  assert.match(schema, /CREATE TABLE IF NOT EXISTS audit_logs/);
  assert.match(schema, /outcome text NOT NULL CHECK \(outcome IN \('success', 'denied', 'failure'\)\)/);
});

test("commerce webhook ingestion rejects revoked connections before decrypting credentials", () => {
  const route = readFileSync(
    new URL("../src/app/api/webhooks/commerce/[organizationId]/[connectionId]/route.ts", import.meta.url),
    "utf8"
  );
  const disabledGuard = route.indexOf('connection.status === "revoked" || connection.status === "paused"');
  const decrypt = route.indexOf("decryptSecret(connection.credential_ciphertext)");

  assert.notEqual(disabledGuard, -1);
  assert.notEqual(decrypt, -1);
  assert.ok(disabledGuard < decrypt);
  // Serialize in-flight ingestion against revocation so a late webhook cannot reactivate the endpoint.
  assert.match(route, /LIMIT 1\s+FOR UPDATE/);
});

test("integrations UI exposes revoke only to managers and renders revoked state distinctly", () => {
  const page = readFileSync(
    new URL("../src/app/integrations/page.tsx", import.meta.url),
    "utf8"
  );
  const actions = readFileSync(
    new URL("../src/app/integrations/connection-actions.tsx", import.meta.url),
    "utf8"
  );

  assert.match(page, /canManageConnections && connection\.provider === "custom_webhook"/);
  assert.match(page, /connection\.status==="revoked"/);
  assert.match(page, /<ShieldOff size=\{11\}\/>/);
  assert.match(actions, /window\.confirm\(/);
  assert.match(actions, /method: "DELETE"/);
  assert.match(actions, /router\.refresh\(\)/);
});

test("revocation and its audit record share one tenant transaction", () => {
  const route = readFileSync(
    new URL("../src/app/api/integrations/webhooks/[connectionId]/route.ts", import.meta.url),
    "utf8"
  );
  const database = readFileSync(new URL("../src/lib/db.ts", import.meta.url), "utf8");
  const tenantTransaction = database.slice(
    database.indexOf("export async function withTenant"),
    database.indexOf("export async function withWebhook")
  );
  const updatePosition = route.indexOf("SET status = 'revoked'");
  const auditPosition = route.indexOf("INSERT INTO audit_logs");

  assert.notEqual(updatePosition, -1);
  assert.notEqual(auditPosition, -1);
  assert.ok(updatePosition < auditPosition);
  assert.match(route, /withTenant\(account\.id, account\.primary_organization_id/);
  assert.match(tenantTransaction, /await client\.query\("BEGIN"\)/);
  assert.match(tenantTransaction, /await client\.query\("COMMIT"\)/);
  assert.match(tenantTransaction, /await client\.query\("ROLLBACK"\)/);
  assert.match(tenantTransaction, /finally\s*\{\s*client\.release\(\)/);
});
