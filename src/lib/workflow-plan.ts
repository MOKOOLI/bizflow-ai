import {
  isSupportedWorkflowTrigger,
  isWorkflowDefinitionV1,
  type WorkflowDefinitionV1
} from "./workflow-definition.ts";

export type WorkflowPlanStepInput = {
  id: string;
  step_key: string;
  step_type: string;
  status: string;
  attempt_count: number;
  max_attempts: number;
};

export type WorkflowPlanInput = {
  executionStatus: string;
  workflowStatus: string;
  triggerType: unknown;
  definition: unknown;
  steps: WorkflowPlanStepInput[];
};

export type WorkflowPlanDecision =
  | "blocked"
  | "awaiting_worker_claim"
  | "review_ready"
  | "in_progress"
  | "human_gate"
  | "already_complete";

export type WorkflowPlanStep = {
  key: string;
  type: string;
  status: string;
  attempt_count: number;
  max_attempts: number;
  disposition:
    | "no_action"
    | "already_succeeded"
    | "would_be_first_step"
    | "already_in_progress"
    | "requires_human_approval"
    | "awaiting_human_decision"
    | "blocked_missing_ledger";
};

export type WorkflowPlan = {
  mode: "plan";
  valid: boolean;
  execution_status: string;
  workflow_status: string;
  trigger_type: string | null;
  next_step: string | null;
  decision: WorkflowPlanDecision;
  blockers: string[];
  steps: WorkflowPlanStep[];
};

const SUPPORTED_STEP_STATUSES = [
  "pending",
  "running",
  "waiting_approval",
  "succeeded",
  "failed",
  "skipped",
  "cancelled"
] as const;

const SUPPORTED_EXECUTION_STATUSES = [
  "queued",
  "running",
  "waiting_approval",
  "failed",
  "succeeded"
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Compiles validated workflow metadata and its persisted step ledger into a
 * deterministic plan. This function is deliberately pure: it performs no I/O,
 * database access, mutation, provider call, or customer contact.
 *
 * A plan is descriptive only. It is never an authorization or dispatch command.
 */
export function compileWorkflowPlan(input: WorkflowPlanInput): WorkflowPlan {
  const blockers: string[] = [];
  const definitionValid = isWorkflowDefinitionV1(input.definition);
  const triggerValid = isSupportedWorkflowTrigger(input.triggerType);
  const executionStatusValid = (SUPPORTED_EXECUTION_STATUSES as readonly string[])
    .includes(input.executionStatus);

  if (!triggerValid) blockers.push("Unsupported workflow trigger.");
  if (!definitionValid) blockers.push("Workflow definition is invalid or unsupported.");
  if (input.workflowStatus !== "active") blockers.push("Workflow is not active.");
  if (!executionStatusValid) blockers.push("Execution status is unsupported.");
  if (!Array.isArray(input.steps)) blockers.push("Step ledger collection is invalid.");

  const definition: WorkflowDefinitionV1 | null = definitionValid
    ? input.definition as WorkflowDefinitionV1
    : null;
  const expected: WorkflowDefinitionV1["steps"] = definition?.steps ?? [];
  const byKey = new Map<string, WorkflowPlanStepInput[]>();

  if (Array.isArray(input.steps)) {
    for (const step of input.steps) {
      if (!isRecord(step) ||
          typeof step.id !== "string" || step.id.length === 0 ||
          typeof step.step_key !== "string" || step.step_key.length === 0 ||
          typeof step.step_type !== "string" ||
          typeof step.status !== "string" ||
          !Number.isInteger(step.attempt_count) || (step.attempt_count as number) < 0 ||
          !Number.isInteger(step.max_attempts) ||
          (step.max_attempts as number) < 1 || (step.max_attempts as number) > 10) {
        blockers.push("Step ledger row contains invalid fields.");
        continue;
      }

      if (!(SUPPORTED_STEP_STATUSES as readonly string[]).includes(step.status)) {
        blockers.push(`Unsupported step status for ${step.step_key}.`);
      } else if (step.status === "skipped" || step.status === "cancelled") {
        blockers.push(`Step ${step.step_key} is ${step.status}; this workflow does not support bypassed steps.`);
      }

      const rows = byKey.get(step.step_key) ?? [];
      rows.push(step as unknown as WorkflowPlanStepInput);
      byKey.set(step.step_key, rows);
    }
  }

  for (const [key, rows] of byKey) {
    if (rows.length > 1) blockers.push(`Duplicate step ledger rows for ${key}.`);
    if (!expected.some((step) => step.key === key)) {
      blockers.push(`Unexpected step ledger row: ${key}.`);
    }
  }

  const planned: WorkflowPlanStep[] = expected.map((expectedStep) => {
    const rows = byKey.get(expectedStep.key) ?? [];
    const row = rows[0];
    if (!row) {
      blockers.push(`Missing step ledger row: ${expectedStep.key}.`);
      return {
        key: expectedStep.key,
        type: expectedStep.type,
        status: "missing",
        attempt_count: 0,
        max_attempts: 0,
        disposition: "blocked_missing_ledger"
      };
    }

    if (row.step_type !== expectedStep.type) {
      blockers.push(`Step type mismatch for ${expectedStep.key}.`);
    }
    if (row.attempt_count > row.max_attempts) {
      blockers.push(`Attempt count exceeds the configured limit for ${expectedStep.key}.`);
    }
    if (row.attempt_count >= row.max_attempts && row.status !== "succeeded") {
      blockers.push(`Attempt limit reached for ${expectedStep.key}.`);
    }
    if (row.status === "waiting_approval" && expectedStep.key !== "request_human_approval") {
      blockers.push("Only the human-approval step may wait for approval.");
    }

    let disposition: WorkflowPlanStep["disposition"] = "no_action";
    if (row.status === "succeeded") disposition = "already_succeeded";
    else if (expectedStep.key === "prepare_recovery_draft" &&
        ["pending", "failed"].includes(row.status) &&
        row.attempt_count < row.max_attempts) disposition = "would_be_first_step";
    else if (expectedStep.key === "prepare_recovery_draft" && row.status === "running") {
      disposition = "already_in_progress";
    } else if (expectedStep.key === "request_human_approval" &&
        ["pending", "failed"].includes(row.status)) {
      disposition = "requires_human_approval";
    } else if (expectedStep.key === "request_human_approval" && row.status === "waiting_approval") {
      disposition = "awaiting_human_decision";
    } else if (expectedStep.key === "request_human_approval" && row.status === "running") {
      disposition = "already_in_progress";
    }

    return {
      key: expectedStep.key,
      type: expectedStep.type,
      status: row.status,
      attempt_count: row.attempt_count,
      max_attempts: row.max_attempts,
      disposition
    };
  });

  if (input.executionStatus === "succeeded") {
    const allStepsSucceeded = expected.length > 0 &&
      expected.every((expectedStep) =>
        planned.some((step) => step.key === expectedStep.key && step.status === "succeeded")
      );
    if (!allStepsSucceeded) {
      blockers.push("Execution is marked succeeded before every expected workflow step succeeded.");
    }
    const completedCleanly = blockers.length === 0 && allStepsSucceeded;
    return {
      mode: "plan",
      valid: completedCleanly,
      execution_status: input.executionStatus,
      workflow_status: input.workflowStatus,
      trigger_type: triggerValid ? String(input.triggerType) : null,
      next_step: null,
      decision: completedCleanly ? "already_complete" : "blocked",
      blockers,
      steps: planned
    };
  }

  let decision: WorkflowPlanDecision = "blocked";
  let nextStep: string | null = null;
  const draft = planned.find((step) => step.key === "prepare_recovery_draft");
  const approval = planned.find((step) => step.key === "request_human_approval");

  if (approval && ["running", "waiting_approval", "succeeded"].includes(approval.status) &&
      draft?.status !== "succeeded") {
    blockers.push("Human-approval step cannot be active or complete before draft preparation succeeds.");
  }

  if (blockers.length === 0) {
    if (input.executionStatus === "queued" || input.executionStatus === "failed") {
      decision = "awaiting_worker_claim";
    } else if (input.executionStatus === "waiting_approval") {
      if (draft?.status === "succeeded" && approval?.status === "waiting_approval") {
        decision = "human_gate";
        nextStep = approval.key;
      } else {
        blockers.push("Execution is waiting for approval but its step ledger is inconsistent.");
      }
    } else if (input.executionStatus === "running" && draft?.status === "running") {
      decision = "in_progress";
      nextStep = draft.key;
    } else if (input.executionStatus === "running" && draft?.status !== "succeeded") {
      decision = "review_ready";
      nextStep = draft?.key ?? null;
    } else if (input.executionStatus === "running" && approval?.status === "running") {
      decision = "in_progress";
      nextStep = approval.key;
    } else if (input.executionStatus === "running" && approval?.status === "waiting_approval") {
      decision = "human_gate";
      nextStep = approval.key;
    } else if (input.executionStatus === "running" && approval?.status === "succeeded") {
      decision = "already_complete";
    } else if (input.executionStatus !== "running") {
      blockers.push("Execution is not in a claimable or running state.");
    } else {
      decision = "human_gate";
      nextStep = approval?.key ?? null;
    }
  }

  return {
    mode: "plan",
    valid: blockers.length === 0,
    execution_status: input.executionStatus,
    workflow_status: input.workflowStatus,
    trigger_type: triggerValid ? String(input.triggerType) : null,
    next_step: nextStep,
    decision,
    blockers,
    steps: planned
  };
}
