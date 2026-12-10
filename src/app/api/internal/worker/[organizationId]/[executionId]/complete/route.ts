import { NextRequest, NextResponse } from "next/server";
import { withWorker } from "@/lib/db";
import { getWorkerAuthorizationStatus, getWorkerOrganizationScopeStatus, isWorkerUuid } from "@/lib/worker-auth";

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

  let body: { lease_token?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body) ||
      typeof body.lease_token !== "string" || !isWorkerUuid(body.lease_token)) {
    return NextResponse.json({ error: "Invalid lease token" }, { status: 400 });
  }

  try {
    const completed = await withWorker(organizationId, async (client) => {
      const execution = await client.query<{ id: string }>(
        `SELECT we.id
         FROM workflow_executions we
         WHERE we.organization_id = $1 AND we.id = $2
           AND we.status = 'running' AND we.lease_token = $3
           AND we.lease_expires_at > clock_timestamp()
         FOR UPDATE`,
        [organizationId, executionId, body.lease_token]
      );
      if (execution.rowCount !== 1) return { reason: "stale" as const };

      const progress = await client.query<{
        expected_steps: number;
        total_steps: number;
        succeeded_steps: number;
      }>(
        `SELECT
           jsonb_array_length(w.definition->'steps')::integer AS expected_steps,
           count(s.id)::integer AS total_steps,
           count(s.id) FILTER (WHERE s.status = 'succeeded')::integer AS succeeded_steps
         FROM workflow_executions we
         INNER JOIN workflows w
           ON w.id = we.workflow_id AND w.organization_id = we.organization_id
         LEFT JOIN workflow_execution_steps s
           ON s.workflow_execution_id = we.id AND s.organization_id = we.organization_id
         WHERE we.organization_id = $1 AND we.id = $2
         GROUP BY w.definition`,
        [organizationId, executionId]
      );

      if (progress.rowCount !== 1 ||
          progress.rows[0].total_steps !== progress.rows[0].expected_steps ||
          progress.rows[0].succeeded_steps !== progress.rows[0].expected_steps) {
        return { reason: "steps_incomplete" as const };
      }

      const result = await client.query<{ id: string }>(
        `UPDATE workflow_executions
         SET status = 'succeeded',
             finished_at = now(),
             lease_token = NULL,
             lease_expires_at = NULL,
             error_code = NULL,
             error_message = NULL
         WHERE organization_id = $1 AND id = $2
           AND status = 'running'
           AND lease_token = $3
           AND lease_expires_at > clock_timestamp()
         RETURNING id`,
        [organizationId, executionId, body.lease_token]
      );
      return result.rowCount === 1
        ? { reason: "completed" as const, id: result.rows[0].id }
        : { reason: "stale" as const };
    });

    if (completed.reason === "stale") {
      return NextResponse.json({ error: "Lease is stale or no longer owned" }, { status: 409 });
    }
    if (completed.reason === "steps_incomplete") {
      return NextResponse.json(
        { error: "Workflow steps are missing or not all succeeded" },
        { status: 409 }
      );
    }

    return NextResponse.json(
      { completed: true, execution_id: completed.id },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return NextResponse.json({ error: "Worker completion failed" }, { status: 500 });
  }
}
