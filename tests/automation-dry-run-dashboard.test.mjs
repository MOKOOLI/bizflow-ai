import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("../src/app/automations/page.tsx", import.meta.url), "utf8");

test("automation dashboard builds dry-run reports from tenant-scoped execution and step records", () => {
  assert.match(page, /withTenant\(account\.id, account\.primary_organization_id/);
  assert.match(page, /buildWorkflowDryRunReport\(/);
  assert.match(page, /FROM workflow_execution_steps/);
  assert.match(page, /workflow_execution_id = ANY\(\$2::uuid\[\]\)/);
  assert.match(page, /WHERE organization_id = \$1/);
  assert.match(page, /Workflow dry-run inspection/);
});

test("dashboard dry-run inspection is explicitly read-only and keeps the human approval gate", () => {
  assert.match(page, /no database writes, provider calls, customer contact, or approval bypass/i);
  assert.match(page, /Human approval remains mandatory/);
  assert.match(page, /never exposes the worker secret/);
  assert.match(page, /Automatic dispatch and retries remain disabled/);
});
