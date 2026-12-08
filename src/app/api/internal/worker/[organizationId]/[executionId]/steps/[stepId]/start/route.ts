import { NextRequest, NextResponse } from "next/server";
import { withWorker } from "@/lib/db";
import { getWorkerAuthorizationStatus, getWorkerOrganizationScopeStatus, isWorkerUuid } from "@/lib/worker-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { organizationId: string; executionId: string; stepId: string };

export async function POST(
  request: NextRequest,
  context: { params: Promise<Params> }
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
    const result = await withWorker(organizationId, async (client) => {
      const execution = await client.query(
        `SELECT id FROM workflow_executions
         WHERE organization_id = $1 AND id = $2
           AND status = 'running' AND lease_token = $3
           AND lease_expires_at > now()
         FOR UPDATE`,
        [organizationId, executionId, body.lease_token]
      );
      if (execution.rowCount !== 1) return { reason: "stale" as const };

      const selected = await client.query<{
        status: string;
        lease_token: string | null;
        attempt_count: number;
        max_attempts: number;
        step_key: string;
      }>(
        `SELECT status, lease_token, attempt_count, max_attempts, step_key
         FROM workflow_execution_steps
         WHERE organization_id = $1 AND workflow_execution_id = $2 AND id = $3
         FOR UPDATE`,
        [organizationId, executionId, stepId]
      );
      if (selected.rowCount !== 1) return { reason: "missing" as const };

      const step = selected.rows[0];
      // Human approval is a control-plane decision, never a worker-executable step.
      // Only the authenticated approval action may move waiting_approval to a terminal state.
      if (step.step_key === "request_human_approval") return { reason: "human_gate" as const };
      if (step.attempt_count >= step.max_attempts) return { reason: "exhausted" as const };
      if (!["pending", "failed", "running"].includes(step.status)) {
        return { reason: "transition" as const };
      }
      if (step.status === "running" && step.lease_token === body.lease_token) {
        return { reason: "already_running" as const };
      }

      if (step.step_key === "request_human_approval") {
        const prerequisite = await client.query(
          `SELECT 1 FROM workflow_execution_steps
           WHERE organization_id = $1 AND workflow_execution_id = $2
             AND step_key = 'prepare_recovery_draft' AND status = 'succeeded'`,
          [organizationId, executionId]
        );
        if (prerequisite.rowCount !== 1) return { reason: "prerequisite" as const };
      }

      const started = await client.query(
        `UPDATE workflow_execution_steps
         SET status = 'running',
             attempt_count = attempt_count + 1,
             lease_token = $4,
             started_at = now(),
             finished_at = NULL,
             error_code = NULL,
             error_message = NULL,
             updated_at = now()
         WHERE organization_id = $1 AND workflow_execution_id = $2 AND id = $3
           AND attempt_count < max_attempts
           AND status IN ('pending', 'failed', 'running')
           AND (status <> 'running' OR lease_token IS DISTINCT FROM $4)
         RETURNING id, step_key, step_type, status, attempt_count, max_attempts`,
        [organizationId, executionId, stepId, body.lease_token]
      );
      return started.rowCount === 1
        ? { reason: "started" as const, step: started.rows[0] }
        : { reason: "transition" as const };
    });

    if (result.reason === "stale") {
      return NextResponse.json({ error: "Lease is stale or no longer owned" }, { status: 409 });
    }
    if (result.reason === "missing") {
      return NextResponse.json({ error: "Workflow step not found" }, { status: 404 });
    }
    if (result.reason === "exhausted") {
      return NextResponse.json({ error: "Workflow step attempt limit reached" }, { status: 409 });
    }
    if (result.reason === "prerequisite") {
      return NextResponse.json({ error: "Required preceding step has not succeeded" }, { status: 409 });
    }
    if (result.reason !== "started") {
      return NextResponse.json({ error: "Workflow step cannot enter running state" }, { status: 409 });
    }

    return NextResponse.json(
      { started: true, step: result.step },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return NextResponse.json({ error: "Workflow step start failed" }, { status: 500 });
  }
}
