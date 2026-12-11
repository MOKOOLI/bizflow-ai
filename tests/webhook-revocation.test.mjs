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
  assert.match(route, /LIMIT 1\\s+FOR UPDATE/);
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
