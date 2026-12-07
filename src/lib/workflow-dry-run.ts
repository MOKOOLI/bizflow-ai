import {
  isSupportedWorkflowTrigger,
  isWorkflowDefinitionV1,
  type WorkflowDefinitionV1
} from "./workflow-definition.ts";

export type DryRunStep = {
  id: string;
  step_key: string;
  step_type: string;
  status: string;
  attempt_count: number;
  max_attempts: number;
};

export type WorkflowDryRunInput = {
  executionStatus: string;
  workflowStatus: string;
  triggerType: unknown;
  definition: unknown;
  steps: DryRunStep[];
};

export type WorkflowDryRunReport = {
  mode: "dry_run";
  valid: boolean;
  execution_status: string;
  workflow_status: string;
  trigger_type: string | null;
  next_step: string | null;
  decision: "blocked" | "awaiting_worker_claim" | "review_ready" | "in_progress" | "human_gate" | "already_complete";
  blockers: string[];
  steps: Array<{
    key: string;
    type: string;
    status: string;
    attempt_count: number;
    max_attempts: number;
    disposition: string;
  }>;
  safety: {
    database_writes: false;
    external_provider_calls: false;
    customer_contact: false;
    approval_bypassed: false;
  };
};

function isDefinition(value: unknown): value is WorkflowDefinitionV1 {
  return isWorkflowDefinitionV1(value);
}

/**
 * Produces a deterministic, side-effect-free inspection of the currently
 * supported recovery workflow. It never mutates execution or step state.
 */
export function buildWorkflowDryRunReport(input: WorkflowDryRunInput): WorkflowDryRunReport {
  const blockers: string[] = [];
  const definitionValid = isDefinition(input.definition);
  const triggerValid = isSupportedWorkflowTrigger(input.triggerType);

  if (!triggerValid) blockers.push("Unsupported workflow trigger.");
  if (!definitionValid) blockers.push("Workflow definition is invalid or unsupported.");
  if (input.workflowStatus !== "active") blockers.push("Workflow is not active.");

  const definition: WorkflowDefinitionV1 | null = definitionValid
    ? input.definition as WorkflowDefinitionV1
    : null;
  const expected: WorkflowDefinitionV1["steps"] = definition?.steps ?? [];
  const byKey = new Map<string, DryRunStep[]>();
  for (const step of input.steps) {
    const current = byKey.get(step.step_key) ?? [];
    current.push(step);
    byKey.set(step.step_key, current);
  }

  for (const [key, rows] of byKey) {
    if (rows.length > 1) blockers.push(`Duplicate step ledger rows for ${key}.`);
    if (!expected.some((step) => step.key === key)) {
      blockers.push(`Unexpected step ledger row: ${key}.`);
    }
  }

  const planned = expected.map((expectedStep) => {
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
    if (row.attempt_count >= row.max_attempts && row.status !== "succeeded") {
      blockers.push(`Attempt limit reached for ${expectedStep.key}.`);
    }

    let disposition = "no_action";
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
      mode: "dry_run", valid: completedCleanly,
      execution_status: input.executionStatus, workflow_status: input.workflowStatus,
      trigger_type: triggerValid ? String(input.triggerType) : null, next_step: null,
      decision: completedCleanly ? "already_complete" : "blocked", blockers, steps: planned,
      safety: { database_writes: false, external_provider_calls: false, customer_contact: false, approval_bypassed: false }
    };
  }

  let decision: WorkflowDryRunReport["decision"] = "blocked";
  let nextStep: string | null = null;
  const draft = planned.find((step) => step.key === "prepare_recovery_draft");
  const approval = planned.find((step) => step.key === "request_human_approval");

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
    } else if (input.executionStatus !== "running") {
      blockers.push("Execution is not in a claimable or running state.");
    } else if (draft?.status === "running") {
      decision = "in_progress";
      nextStep = draft.key;
    } else if (draft?.status !== "succeeded") {
      decision = "review_ready";
      nextStep = draft?.key ?? null;
    } else if (approval?.status === "succeeded") {
      decision = "already_complete";
    } else {
      decision = "human_gate";
      nextStep = approval?.key ?? null;
    }
  }

  return {
    mode: "dry_run",
    valid: blockers.length === 0,
    execution_status: input.executionStatus,
    workflow_status: input.workflowStatus,
    trigger_type: triggerValid ? String(input.triggerType) : null,
    next_step: nextStep,
    decision,
    blockers,
    steps: planned,
    safety: {
      database_writes: false,
      external_provider_calls: false,
      customer_contact: false,
      approval_bypassed: false
    }
  };
}
