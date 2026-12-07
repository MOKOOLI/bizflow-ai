export const WORKFLOW_SCHEMA_VERSION = 1 as const;

export const SUPPORTED_WORKFLOW_TRIGGERS = [
  "commerce.checkout_abandoned"
] as const;

export const SUPPORTED_WORKFLOW_STEP_TYPES = [
  "prepare_recovery_draft",
  "request_human_approval"
] as const;

export type SupportedWorkflowTrigger = (typeof SUPPORTED_WORKFLOW_TRIGGERS)[number];
export type SupportedWorkflowStepType = (typeof SUPPORTED_WORKFLOW_STEP_TYPES)[number];

export type WorkflowDefinitionV1 = {
  schema_version: 1;
  approval_required: true;
  outbound_enabled: false;
  attribution_window_hours: number;
  steps: Array<{
    key: string;
    type: SupportedWorkflowStepType;
  }>;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, expected: string[]): boolean {
  const actual = Object.keys(value).sort();
  return actual.length === expected.length &&
    actual.every((key, index) => key === [...expected].sort()[index]);
}

export function isSupportedWorkflowTrigger(value: unknown): value is SupportedWorkflowTrigger {
  return typeof value === "string" &&
    (SUPPORTED_WORKFLOW_TRIGGERS as readonly string[]).includes(value);
}

/**
 * Strictly validates the only workflow definition version currently supported.
 * Unknown versions, properties, triggers, and step types fail closed.
 * This validates configuration only; it does not execute workflow actions.
 */
export function isWorkflowDefinitionV1(value: unknown): value is WorkflowDefinitionV1 {
  if (!isRecord(value) || !hasExactKeys(value, [
    "schema_version",
    "approval_required",
    "outbound_enabled",
    "attribution_window_hours",
    "steps"
  ])) return false;

  if (value.schema_version !== WORKFLOW_SCHEMA_VERSION ||
      value.approval_required !== true ||
      value.outbound_enabled !== false ||
      !Number.isInteger(value.attribution_window_hours) ||
      (value.attribution_window_hours as number) < 1 ||
      (value.attribution_window_hours as number) > 720 ||
      !Array.isArray(value.steps) ||
      value.steps.length < 1 ||
      value.steps.length > 8) return false;

  if (value.steps.length !== 2) return false;

  const keys = new Set<string>();
  for (const step of value.steps) {
    if (!isRecord(step) || !hasExactKeys(step, ["key", "type"])) return false;
    if (typeof step.key !== "string" ||
        !/^[a-z][a-z0-9_]{0,59}$/.test(step.key) ||
        keys.has(step.key)) return false;
    if (typeof step.type !== "string" ||
        !(SUPPORTED_WORKFLOW_STEP_TYPES as readonly string[]).includes(step.type)) return false;
    keys.add(step.key);
  }

  const [draftStep, approvalStep] = value.steps as Array<Record<string, unknown>>;
  return draftStep.key === "prepare_recovery_draft" &&
    draftStep.type === "prepare_recovery_draft" &&
    approvalStep.key === "request_human_approval" &&
    approvalStep.type === "request_human_approval";
}
