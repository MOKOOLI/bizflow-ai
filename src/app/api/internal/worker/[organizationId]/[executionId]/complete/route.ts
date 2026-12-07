import { NextRequest, NextResponse } from "next/server";
import { withWebhook } from "@/lib/db";
import { getWorkerAuthorizationStatus, isWorkerUuid } from "@/lib/worker-auth";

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

  let body: { lease_token?: unknown };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body) || typeof body.lease_token !== "string" || !isWorkerUuid(body.lease_token)) {
    return NextResponse.json({ error: "Invalid lease token" }, { status: 400 });
  }

  try {
    const completed = await withWebhook(organizationId, async (client) =>
      client.query<{ id: string }>(
        `UPDATE workflow_executions
         SET status = 'succeeded',
             finished_at = now(),
             lease_token = NULL,
             lease_expires_at = NULL,
             error_code = NULL,
             error_message = NULL
         WHERE organization_id = $1
           AND id = $2
           AND status = 'running'
           AND lease_token = $3
           AND lease_expires_at > now()
         RETURNING id`,
        [organizationId, executionId, body.lease_token]
      )
    );

    if (completed.rowCount !== 1) {
      return NextResponse.json({ error: "Lease is stale or no longer owned" }, { status: 409 });
    }

    return NextResponse.json(
      { completed: true, execution_id: completed.rows[0].id },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch {
    return NextResponse.json({ error: "Worker completion failed" }, { status: 500 });
  }
}
