import { NextRequest, NextResponse } from "next/server";
import { withWorker } from "@/lib/db";
import { getWorkerAuthorizationStatus, getWorkerOrganizationScopeStatus, isWorkerUuid } from "@/lib/worker-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_ERROR_CODES = new Set([
  "WORKFLOW_STEP_FAILED",
  "TEMPORARY_FAILURE",
  "CONFIGURATION_ERROR",
  "DEPENDENCY_UNAVAILABLE"
]);

const SAFE_ERROR_MESSAGES: Record<string, string> = {
  WORKFLOW_STEP_FAILED: "Workflow step failed.",
  TEMPORARY_FAILURE: "Workflow step encountered a temporary failure.",
  CONFIGURATION_ERROR: "Workflow step configuration is invalid.",
  DEPENDENCY_UNAVAILABLE: "A required dependency is unavailable."
};

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ organizationId: string; executionId: string; stepId: string }> }
) {
  const authorization = getWorkerAuthorizationStatus(request);
  if (authorization === "not_configured") {
    return NextResponse.json({ error: "Worker is not configured" }, { status: 503 });
  }
  if (authorization !== "authorized") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { organizationId, executionId, stepId } = await context.params;
  if (![organizationId, executionId, stepId].every(isWorkerUuid)) {
    return NextResponse.json({ error: "Invalid worker resource" }, { status: 400 });
  }

  const organizationScope = getWorkerOrganizationScopeStatus(organizationId);
  if (organizationScope === "not_configured") {
    return NextResponse.json({ error: "Worker organization scope is not configured" }, { status: 503 });
  }
  if (organizationScope !== "allowed") {
    return NextResponse.json({ error: "Worker organization is outside the configured scope" }, { status: 403 });
  }

  let body: { lease_token?: unknown; error_code?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      typeof body.lease_token !== "string" || !isWorkerUuid(body.lease_token)) {
    return NextResponse.json({ error: "Invalid lease token" }, { status: 400 });
  }
  if (typeof body.error_code !== "string" || !ALLOWED_ERROR_CODES.has(body.error_code)) {
    return NextResponse.json({ error: "Unsupported error code" }, { status: 400 });
  }

  const errorCode = body.error_code as keyof typeof SAFE_ERROR_MESSAGES;
  const leaseToken = body.lease_token;

  try {
    const failed = await withWorker(organizationId, async (client) => {
      const execution = await client.query(
        `SELECT we.id FROM workflow_executions we
         INNER JOIN workflow_execution_steps s
           ON s.organization_id = we.organization_id
          AND s.workflow_execution_id = we.id
         WHERE we.organization_id = $1 AND we.id = $2
           AND s.id = $4 AND s.step_key = 'prepare_recovery_draft'
           AND s.step_type = 'prepare_recovery_draft'
           AND we.status = 'running' AND we.lease_token = $3
           AND we.lease_expires_at > clock_timestamp()
         FOR UPDATE OF we`,
        [organizationId, executionId, leaseToken, stepId]
      );
      if (execution.rowCount !== 1) return null;

      return client.query<{
        id: string;
        step_key: string;
        status: string;
        attempt_count: number;
        max_attempts: number;
      }>(
        `UPDATE workflow_execution_steps
         SET status = 'failed',
             finished_at = now(),
             lease_token = NULL,
             error_code = $4,
             error_message = $5,
             updated_at = now()
         WHERE organization_id = $1 AND workflow_execution_id = $2 AND id = $3
           AND step_key = 'prepare_recovery_draft'
           AND step_type = 'prepare_recovery_draft'
           AND status = 'running' AND lease_token = $6
           AND EXISTS (
             SELECT 1 FROM workflow_executions live
             WHERE live.organization_id = $1 AND live.id = $2
               AND live.status = 'running' AND live.lease_token = $6
               AND live.lease_expires_at > clock_timestamp()
           )
         RETURNING id, step_key, status, attempt_count, max_attempts`,
        [organizationId, executionId, stepId, errorCode, SAFE_ERROR_MESSAGES[errorCode], leaseToken]
      );
    });

    if (!failed) {
      return NextResponse.json({ error: "Lease is stale or no longer owned" }, { status: 409 });
    }
    if (failed.rowCount !== 1) {
      return NextResponse.json({ error: "Step is not running under this lease" }, { status: 409 });
    }

    const step = failed.rows[0];
    return NextResponse.json(
      { failed: true, retryable: step.attempt_count < step.max_attempts, step },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return NextResponse.json({ error: "Workflow step failure update failed" }, { status: 500 });
  }
}
