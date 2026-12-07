import {
  compileWorkflowPlan,
  type WorkflowPlanInput,
  type WorkflowPlanStepInput
} from "./workflow-plan.ts";

export type DryRunStep = WorkflowPlanStepInput;
export type WorkflowDryRunInput = WorkflowPlanInput;

export type WorkflowDryRunReport = Omit<ReturnType<typeof compileWorkflowPlan>, "mode"> & {
  mode: "dry_run";
  safety: {
    database_writes: false;
    external_provider_calls: false;
    customer_contact: false;
    approval_bypassed: false;
  };
};

/**
 * Compatibility adapter for the existing inspection API.
 * The underlying compiler remains pure and returns descriptive metadata only.
 */
export function buildWorkflowDryRunReport(input: WorkflowDryRunInput): WorkflowDryRunReport {
  const plan = compileWorkflowPlan(input);
  return {
    ...plan,
    mode: "dry_run",
    safety: {
      database_writes: false,
      external_provider_calls: false,
      customer_contact: false,
      approval_bypassed: false
    }
  };
}
