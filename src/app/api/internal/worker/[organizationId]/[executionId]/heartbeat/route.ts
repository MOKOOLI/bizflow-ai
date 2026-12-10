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
  if (!body || typeof body !== "object" || Array.isArray(body) || typeof body.lease_token !== "string" || !isWorkerUuid(body.lease_token)) {
    return NextResponse.json({ error: "Invalid lease token" }, { status: 400 });
  }

  try {
    const renewed = await withWorker(organizationId, async (client) =>
      client.query<{ lease_expires_at: string }>(
        `UPDATE workflow_executions
         SET lease_expires_at = clock_timestamp() + interval '5 minutes'
         WHERE organization_id = $1
           AND id = $2
           AND status = 'running'
           AND lease_token = $3
           AND lease_expires_at > clock_timestamp()
         RETURNING lease_expires_at`,
        [organizationId, executionId, body.lease_token]
      )
    );

    if (renewed.rowCount !== 1) {
      return NextResponse.json({ error: "Lease is stale or no longer owned" }, { status: 409 });
    }

    return NextResponse.json(
      { renewed: true, lease_expires_at: renewed.rows[0].lease_expires_at },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (error) {
    // Database error messages can contain connection details or SQL context.
    // Keep production logs useful without serializing the raw error object.
    const code =
      typeof error === "object" && error !== null && "code" in error &&
      typeof error.code === "string" && /^[0-9A-Z_]{1,32}$/.test(error.code)
        ? error.code
        : "unknown";
    console.error("[worker-heartbeat] database operation failed", { code });
    return NextResponse.json({ error: "Worker heartbeat failed" }, { status: 500 });
  }
}
