import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const root = new URL("../src/app/api/internal/worker/[organizationId]/[executionId]/", import.meta.url);
const start = readFileSync(new URL("steps/[stepId]/start/route.ts", root), "utf8");
const stepComplete = readFileSync(new URL("steps/[stepId]/complete/route.ts", root), "utf8");
const stepFail = readFileSync(new URL("steps/[stepId]/fail/route.ts", root), "utf8");
const executionComplete = readFileSync(new URL("complete/route.ts", root), "utf8");
const migration = readFileSync(new URL("../db/migrations/0019_workflow_step_fencing.sql", import.meta.url), "utf8");
const docs = readFileSync(new URL("../docs/WORKER_ROLLOUT.md", import.meta.url), "utf8");

test("step transitions require an authenticated, live execution lease and tenant transaction", () => {
  for (const route of [start, stepComplete, stepFail]) {
    assert.match(route, /getWorkerAuthorizationStatus\\(request\\)/);
    assert.match(route, /withWorker\\(organizationId/);
    assert.match(route, /lease_token = \\$3/);
    assert.match(route, /lease_expires_at > clock_timestamp\\(\\)/);
    assert.match(route, /FOR UPDATE/);
    assert.match(route, /Cache-Control.*no-store/);
    assert.match(route, /Array\\.isArray\\(body\\)/);
  }
});

test("step start is fenced, bounded, and respects the approval prerequisite", () => {
  assert.match(start, /attempt_count >= step\\.max_attempts/);
  assert.match(start, /attempt_count = attempt_count \\+ 1/);
  assert.match(start, /lease_token = \\$4/);
  assert.match(start, /lease_token IS DISTINCT FROM \\$4/);
  assert.match(start, /prepare_recovery_draft/);
  assert.match(start, /step\\.step_key === "request_human_approval"/);
  assert.match(start, /reason: "human_gate"/);
  assert.match(start, /step\\.step_key !== "prepare_recovery_draft"/);
  assert.match(start, /step\\.step_type !== "prepare_recovery_draft"/);
  assert.match(start, /step_type = 'prepare_recovery_draft'/);
  assert.match(start, /reason: "unsupported_step"/);
  assert.match(start, /Human approval and unknown\\/future step types stay outside the worker plane/);
  assert.match(start, /FOR UPDATE/);
});

test("step completion and failure only transition the step owned by the current lease", () => {
  assert.match(stepComplete, /SET status = 'succeeded'/);
  assert.match(stepComplete, /step_key = 'prepare_recovery_draft'/);
  assert.match(stepComplete, /step_type = 'prepare_recovery_draft'/);
  assert.match(stepComplete, /status = 'running' AND lease_token = \\$4/);
  assert.match(stepComplete, /lease_token = NULL/);
  assert.match(stepFail, /SET status = 'failed'/);
  assert.match(stepFail, /ALLOWED_ERROR_CODES/);
  assert.match(stepFail, /SAFE_ERROR_MESSAGES/);
  assert.match(stepFail, /step_key = 'prepare_recovery_draft'/);
  assert.match(stepFail, /step_type = 'prepare_recovery_draft'/);
  assert.match(stepFail, /status = 'running' AND lease_token = \\$6/);
  assert.doesNotMatch(stepFail, /body\\.error_message/);
});

test("execution cannot complete until all expected steps succeeded", () => {
  assert.match(executionComplete, /jsonb_array_length\\(w\\.definition->'steps'\\)/);
  assert.match(executionComplete, /total_steps !== progress\\.rows\\[0\\]\\.expected_steps/);
  assert.match(executionComplete, /succeeded_steps !== progress\\.rows\\[0\\]\\.expected_steps/);
  assert.match(executionComplete, /FOR UPDATE/);
});

test("step fencing migration adds bounded attempts and lease ownership", () => {
  assert.match(migration, /ADD COLUMN IF NOT EXISTS lease_token uuid/);
  assert.match(migration, /ADD COLUMN IF NOT EXISTS max_attempts integer NOT NULL DEFAULT 3/);
  assert.match(migration, /CHECK \\(max_attempts BETWEEN 1 AND 10\\)/);
  assert.match(migration, /WHERE status = 'running'/);
  assert.match(docs, /0019_workflow_step_fencing\\.sql/);
  assert.match(docs, /execution cannot complete while a step is missing or unfinished/);
  assert.match(docs, /do not execute workflow actions/i);
});
