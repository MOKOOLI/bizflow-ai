import { NextRequest, NextResponse } from "next/server";
import { withWorker } from "@/lib/db";
import { getWorkerAuthorizationStatus, getWorkerOrganizationScopeStatus, isWorkerUuid } from "@/lib/worker-auth";
import { buildWorkflowDryRunReport, type DryRunStep } from "@/lib/workflow-dry-run";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ organizationId: string; executionId: string }> }
) {
  const authorization = getWorkerAuthorizationStatus(request);
  if (authorization === "not_configured") {
    return NextResponse.json({ error: "Worker is not configured" }, { status: 503 });
  }
  if (authorization !== "authorized") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { organizationId, executionId } = await context.params;
  if (!isWorkerUuid(organizationId) || !isWorkerUuid(executionId)) {
    return NextResponse.json({ error: "Invalid worker resource" }, { status: 400 });
  }

  const organizationScope = getWorkerOrganizationScopeStatus(organizationId);
  if (organizationScope === "not_configured") {
    return NextResponse.json({ error: "Worker organization scope is not configured" }, { status: 503 });
  }
  if (organizationScope !== "allowed") {
    return NextResponse.json({ error: "Worker organization is outside the configured scope" }, { status: 403 });
  }

  try {
    const report = await withWorker(organizationId, async (client) => {
      const result = await client.query<{
        execution_status: string;
        workflow_status: string;
        trigger_type: string;
        definition: unknown;
      }>(
        `SELECT we.status AS execution_status, w.status AS workflow_status,
                w.trigger_type, w.definition
         FROM workflow_executions we
         INNER JOIN workflows w
           ON w.id = we.workflow_id AND w.organization_id = we.organization_id
         WHERE we.organization_id = $1 AND we.id = $2`,
        [organizationId, executionId]
      );
      if (result.rowCount !== 1) return null;

      const stepRows = await client.query<DryRunStep>(
        `SELECT id, step_key, step_type, status, attempt_count, max_attempts
         FROM workflow_execution_steps
         WHERE organization_id = $1 AND workflow_execution_id = $2
         ORDER BY created_at ASC, step_key ASC`,
        [organizationId, executionId]
      );

      return buildWorkflowDryRunReport({
        executionStatus: result.rows[0].execution_status,
        workflowStatus: result.rows[0].workflow_status,
        triggerType: result.rows[0].trigger_type,
        definition: result.rows[0].definition,
        steps: stepRows.rows
      });
    });

    if (!report) {
      return NextResponse.json({ error: "Workflow execution not found" }, { status: 404 });
    }

    return NextResponse.json(report, {
      status: 200,
      headers: { "Cache-Control": "no-store" }
    });
  } catch {
    return NextResponse.json({ error: "Workflow dry-run inspection failed" }, { status: 500 });
  }
}
