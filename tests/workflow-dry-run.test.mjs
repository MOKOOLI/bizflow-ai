import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { buildWorkflowDryRunReport } from "../src/lib/workflow-dry-run.ts";
import { compileWorkflowPlan } from "../src/lib/workflow-plan.ts";

const definition = {
  schema_version: 1,
  approval_required: true,
  outbound_enabled: false,
  attribution_window_hours: 72,
  steps: [
    { key: "prepare_recovery_draft", type: "prepare_recovery_draft" },
    { key: "request_human_approval", type: "request_human_approval" }
  ]
};
const step = (key, status, attempt_count = 0) => ({
  id: key, step_key: key, step_type: key, status, attempt_count, max_attempts: 3
});
const input = (overrides = {}) => ({
  executionStatus: "running",
  workflowStatus: "active",
  triggerType: "commerce.checkout_abandoned",
  definition,
  steps: [step("prepare_recovery_draft", "pending"), step("request_human_approval", "pending")],
  ...overrides
});

test("pure plan compiler identifies the first step without executing or mutating state", () => {
  const value = input();
  const before = structuredClone(value);
  const plan = compileWorkflowPlan(value);
  assert.equal(plan.mode, "plan");
  assert.equal(plan.valid, true);
  assert.equal(plan.decision, "review_ready");
  assert.equal(plan.next_step, "prepare_recovery_draft");
  assert.deepEqual(value, before);
});

test("pure plan compiler preserves the human approval gate", () => {
  const plan = compileWorkflowPlan(input({
    steps: [step("prepare_recovery_draft", "succeeded"), step("request_human_approval", "pending")]
  }));
  assert.equal(plan.decision, "human_gate");
  assert.equal(plan.next_step, "request_human_approval");
  assert.equal(plan.steps[1].disposition, "requires_human_approval");
});

test("planner blocks approval states before draft preparation succeeds", () => {
  for (const approvalStatus of ["running", "waiting_approval", "succeeded"]) {
    const report = buildWorkflowDryRunReport(input({
      executionStatus: approvalStatus === "waiting_approval" ? "waiting_approval" : "running",
      steps: [
        step("prepare_recovery_draft", "pending"),
        step("request_human_approval", approvalStatus, approvalStatus === "succeeded" ? 1 : 0)
      ]
    }));
    assert.equal(report.valid, false, approvalStatus);
    assert.equal(report.decision, "blocked", approvalStatus);
    assert.ok(
      report.blockers.some((item) => item.includes("before draft preparation succeeds")),
      approvalStatus
    );
  }
});

test("pure plan compiler identifies an approval step already running without bypassing the gate", () => {
  const plan = compileWorkflowPlan(input({
    steps: [step("prepare_recovery_draft", "succeeded"), step("request_human_approval", "running", 1)]
  }));
  assert.equal(plan.valid, true);
  assert.equal(plan.decision, "in_progress");
  assert.equal(plan.next_step, "request_human_approval");
});

test("pure plan compiler fails closed on unknown or bypassed ledger states", () => {
  for (const status of ["unknown_status", "skipped", "cancelled"]) {
    const plan = compileWorkflowPlan(input({
      steps: [step("prepare_recovery_draft", status), step("request_human_approval", "pending")]
    }));
    assert.equal(plan.valid, false, status);
    assert.equal(plan.decision, "blocked", status);
  }
});

test("pure plan compiler rejects malformed attempt counters and limits", () => {
  const invalidCounter = compileWorkflowPlan(input({
    steps: [step("prepare_recovery_draft", "pending", -1), step("request_human_approval", "pending")]
  }));
  assert.equal(invalidCounter.valid, false);
  assert.ok(invalidCounter.blockers.some((item) => item.includes("invalid fields")));

  const overLimit = compileWorkflowPlan(input({
    steps: [
      { ...step("prepare_recovery_draft", "failed", 4), max_attempts: 3 },
      step("request_human_approval", "pending")
    ]
  }));
  assert.equal(overLimit.valid, false);
  assert.ok(overLimit.blockers.some((item) => item.includes("exceeds the configured limit")));
});

test("pure plan compiler rejects unsupported execution states and inactive workflows", () => {
  const unsupported = compileWorkflowPlan(input({ executionStatus: "dispatching" }));
  assert.equal(unsupported.valid, false);
  assert.ok(unsupported.blockers.some((item) => item.includes("Execution status is unsupported")));

  const inactive = compileWorkflowPlan(input({ workflowStatus: "paused" }));
  assert.equal(inactive.valid, false);
  assert.equal(inactive.decision, "blocked");
});

test("dry run identifies the first draft-preparation step without executing it", () => {
  const report = buildWorkflowDryRunReport(input());
  assert.equal(report.valid, true);
  assert.equal(report.decision, "review_ready");
  assert.equal(report.next_step, "prepare_recovery_draft");
  assert.equal(report.safety.database_writes, false);
  assert.equal(report.safety.external_provider_calls, false);
  assert.equal(report.safety.customer_contact, false);
});

test("dry run stops at the human approval gate after draft preparation", () => {
  const report = buildWorkflowDryRunReport(input({
    steps: [step("prepare_recovery_draft", "succeeded"), step("request_human_approval", "pending")]
  }));
  assert.equal(report.decision, "human_gate");
  assert.equal(report.next_step, "request_human_approval");
  assert.equal(report.steps[1].disposition, "requires_human_approval");
  assert.equal(report.safety.approval_bypassed, false);
});

test("dry run preserves the human approval gate for a persisted waiting_approval execution", () => {
  const report = buildWorkflowDryRunReport(input({
    executionStatus: "waiting_approval",
    steps: [step("prepare_recovery_draft", "succeeded"), step("request_human_approval", "waiting_approval")]
  }));
  assert.equal(report.valid, true);
  assert.equal(report.decision, "human_gate");
  assert.equal(report.next_step, "request_human_approval");
  assert.equal(report.safety.approval_bypassed, false);
});

test("dry run reports already-running and completed executions", () => {
  const running = buildWorkflowDryRunReport(input({
    steps: [step("prepare_recovery_draft", "running"), step("request_human_approval", "pending")]
  }));
  assert.equal(running.decision, "in_progress");
  const completed = buildWorkflowDryRunReport(input({
    executionStatus: "succeeded",
    steps: [step("prepare_recovery_draft", "succeeded"), step("request_human_approval", "succeeded")]
  }));
  assert.equal(completed.decision, "already_complete");
});

test("dry run rejects succeeded executions with unfinished or missing ledger steps", () => {
  const unfinished = buildWorkflowDryRunReport(input({
    executionStatus: "succeeded",
    steps: [step("prepare_recovery_draft", "succeeded"), step("request_human_approval", "pending")]
  }));
  assert.equal(unfinished.valid, false);
  assert.equal(unfinished.decision, "blocked");
  assert.ok(unfinished.blockers.some((item) => item.includes("marked succeeded before every expected workflow step")));

  const missing = buildWorkflowDryRunReport(input({
    executionStatus: "succeeded",
    steps: [step("prepare_recovery_draft", "succeeded")]
  }));
  assert.equal(missing.valid, false);
  assert.equal(missing.decision, "blocked");
  assert.ok(missing.blockers.some((item) => item.includes("Missing step ledger row")));
});

test("dry run fails closed on unsupported definitions, triggers, and missing ledger rows", () => {
  const unsupported = buildWorkflowDryRunReport(input({ triggerType: "unknown.trigger" }));
  assert.equal(unsupported.valid, false);
  assert.equal(unsupported.decision, "blocked");
  const missing = buildWorkflowDryRunReport(input({ steps: [step("prepare_recovery_draft", "pending")] }));
  assert.equal(missing.valid, false);
  assert.ok(missing.blockers.some((item) => item.includes("Missing step ledger row")));
});

test("dry run blocks exhausted steps and never claims to perform side effects", () => {
  const report = buildWorkflowDryRunReport(input({
    steps: [step("prepare_recovery_draft", "failed", 3), step("request_human_approval", "pending")]
  }));
  assert.equal(report.valid, false);
  assert.ok(report.blockers.some((item) => item.includes("Attempt limit reached")));
  assert.deepEqual(report.safety, {
    database_writes: false,
    external_provider_calls: false,
    customer_contact: false,
    approval_bypassed: false
  });
});

test("pure plan compiler has no database, network, environment, or clock dependencies", () => {
  const source = readFileSync(new URL("../src/lib/workflow-plan.ts", import.meta.url), "utf8");
  assert.doesNotMatch(source, /fetch\(|https?:\/\/|process\.env|Date\.now\(|new Date\(|randomUUID\(|\b(INSERT INTO|UPDATE\s+|DELETE FROM)\b/i);
  assert.doesNotMatch(source, /from ["'](?:node:|@neondatabase|pg|postgres)/);
});

test("internal dry-run route is authenticated and read-only", () => {
  const route = readFileSync(
    new URL("../src/app/api/internal/worker/[organizationId]/[executionId]/dry-run/route.ts", import.meta.url),
    "utf8"
  );
  assert.match(route, /getWorkerAuthorizationStatus/);
  assert.match(route, /withWorker/);
  assert.match(route, /SELECT we\.status AS execution_status/);
  assert.match(route, /SELECT id, step_key, step_type, status, attempt_count, max_attempts/);
  assert.doesNotMatch(route, /\b(INSERT INTO|UPDATE\s+workflow_|DELETE FROM)\b/i);
  assert.doesNotMatch(route, /fetch\(|https?:\/\//i);
});
