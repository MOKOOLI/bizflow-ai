import { NextRequest, NextResponse } from "next/server";
import { withWorker } from "@/lib/db";
import { getWorkerAuthorizationStatus, getWorkerOrganizationScopeStatus, isWorkerUuid } from "@/lib/worker-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED_ERROR_CODES = new Set([
  "WORKFLOW_STEP_FAILED",
  "TEMPORARY_FAILURE",
  "CONFIGURATION_ERROR",
  "EXECUTION_TIMEOUT",
  "DEPENDENCY_UNAVAILABLE"
]);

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

  let body: { lease_token?: unknown; error_code?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body) || typeof body.lease_token !== "string" || !isWorkerUuid(body.lease_token)) {
    return NextResponse.json({ error: "Invalid lease token" }, { status: 400 });
  }
  if (typeof body.error_code !== "string" || !ALLOWED_ERROR_CODES.has(body.error_code)) {
    return NextResponse.json({ error: "Unsupported error code" }, { status: 400 });
  }

  try {
    const failed = await withWorker(organizationId, async (client) =>
      client.query<{
        status: string;
        attempt_count: number;
        max_attempts: number;
        next_attempt_at: string;
      }>(
        `UPDATE workflow_executions
         SET status = 'failed',
             finished_at = CASE
               WHEN attempt_count >= max_attempts THEN now()
               ELSE NULL
             END,
             next_attempt_at = CASE
               WHEN attempt_count >= max_attempts THEN now()
               ELSE now() + make_interval(
                 secs => LEAST(60 * power(2, GREATEST(attempt_count - 1, 0)), 3600)::integer
               )
             END,
             lease_token = NULL,
             lease_expires_at = NULL,
             error_code = $4,
             error_message = CASE
               WHEN attempt_count >= max_attempts
                 THEN 'Execution exhausted its configured attempt limit.'
               ELSE 'Worker execution failed; a retry has been scheduled.'
             END
         WHERE organization_id = $1
           AND id = $2
           AND status = 'running'
           AND lease_token = $3
           AND lease_expires_at > clock_timestamp()
         RETURNING status, attempt_count, max_attempts, next_attempt_at`,
        [organizationId, executionId, body.lease_token, body.error_code]
      )
    );

    if (failed.rowCount !== 1) {
      return NextResponse.json({ error: "Lease is stale or no longer owned" }, { status: 409 });
    }

    const execution = failed.rows[0];
    const terminal = execution.attempt_count >= execution.max_attempts;
    return NextResponse.json(
      {
        failed: true,
        terminal,
        attempt_count: execution.attempt_count,
        max_attempts: execution.max_attempts,
        next_attempt_at: terminal ? null : execution.next_attempt_at
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return NextResponse.json({ error: "Worker failure update failed" }, { status: 500 });
  }
}
