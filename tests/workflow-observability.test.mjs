import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const page = readFileSync(new URL("../src/app/automations/page.tsx", import.meta.url), "utf8");

test("automation observability reads execution metrics inside the authenticated tenant transaction", () => {
  assert.match(page, /withTenant\(account\.id, account\.primary_organization_id/);
  assert.match(page, /FROM workflow_executions/);
  assert.match(page, /count\(\*\) FILTER \(WHERE status = 'queued'\)/);
  assert.match(page, /count\(\*\) FILTER \(WHERE status = 'failed'\)/);
  assert.match(page, /INNER JOIN workflows/);
  assert.match(page, /ORDER BY we\.created_at DESC/);
  assert.match(page, /import \{[^}]*Zap[^}]*\} from "lucide-react"/);
});

test("automation UI clearly distinguishes observability from an active dispatch worker", () => {
  assert.match(page, /Automatic dispatch and retries remain disabled/);
  assert.match(page, /no customer messages are sent from this page/);
  assert.match(page, /Recent execution activity/);
});
