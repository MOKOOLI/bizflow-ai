import { NextRequest, NextResponse } from "next/server";
import { withWorker } from "@/lib/db";
import {
  getWorkerAuthorizationStatus,
  getWorkerOrganizationScopeStatus,
  isWorkerUuid
} from "@/lib/worker-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ organizationId: string }> }
) {
  const authorization = getWorkerAuthorizationStatus(request);
  if (authorization === "not_configured") {
    return NextResponse.json({ error: "Worker is not configured" }, { status: 503 });
  }
  if (authorization !== "authorized") {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { organizationId } = await context.params;
  if (!isWorkerUuid(organizationId)) {
    return NextResponse.json({ error: "Invalid organization" }, { status: 400 });
  }

  const organizationScope = getWorkerOrganizationScopeStatus(organizationId);
  if (organizationScope === "not_configured") {
    return NextResponse.json({ error: "Worker organization scope is not configured" }, { status: 503 });
  }
  if (organizationScope !== "allowed") {
    return NextResponse.json({ error: "Worker organization is outside the configured scope" }, { status: 403 });
  }

  try {
    const claimed = await withWorker(organizationId, async (client) => {
      // Mark exhausted work terminal before claiming. Waiting approvals are never
      // eligible for dispatch, and paused workflows are deliberately left untouched.
      await client.query(
        `UPDATE workflow_executions
         SET status = 'failed',
             finished_at = now(),
             lease_token = NULL,
             lease_expires_at = NULL,
             error_code = 'MAX_ATTEMPTS_EXCEEDED',
             error_message = 'Execution exhausted its configured attempt limit.'
         WHERE organization_id = $1
           AND status IN ('queued', 'failed', 'running')
           AND attempt_count >= max_attempts
           AND (status <> 'running' OR lease_expires_at <= clock_timestamp())`,
        [organizationId]
      );

      const result = await client.query<{
        id: string;
        workflow_id: string;
        attempt_count: number;
        lease_token: string;
        lease_expires_at: string;
      }>(
        `WITH candidates AS (
           SELECT we.id
           FROM workflow_executions we
           INNER JOIN workflows w
             ON w.id = we.workflow_id
            AND w.organization_id = we.organization_id
            AND w.status = 'active'
           WHERE we.organization_id = $1
             AND we.attempt_count < we.max_attempts
             AND (
               (we.status IN ('queued', 'failed')
                AND we.scheduled_at <= clock_timestamp()
                AND we.next_attempt_at <= clock_timestamp())
               OR
               (we.status = 'running' AND we.lease_expires_at <= clock_timestamp())
             )
           ORDER BY we.next_attempt_at ASC, we.scheduled_at ASC, we.created_at ASC
           FOR UPDATE OF we SKIP LOCKED
           LIMIT 10
         )
         UPDATE workflow_executions we
         SET status = 'running',
             attempt_count = we.attempt_count + 1,
             started_at = COALESCE(we.started_at, now()),
             last_attempt_at = now(),
             lease_token = gen_random_uuid(),
             lease_expires_at = clock_timestamp() + interval '5 minutes',
             error_code = NULL,
             error_message = NULL,
             finished_at = NULL
         FROM candidates c
         WHERE we.id = c.id
           AND we.organization_id = $1
         RETURNING we.id, we.workflow_id, we.attempt_count,
                   we.lease_token, we.lease_expires_at`,
        [organizationId]
      );

      return result.rows;
    });

    return NextResponse.json(
      { claimed: claimed.length, lease_duration_seconds: 300, executions: claimed },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return NextResponse.json({ error: "Worker claim failed" }, { status: 500 });
  }
}
