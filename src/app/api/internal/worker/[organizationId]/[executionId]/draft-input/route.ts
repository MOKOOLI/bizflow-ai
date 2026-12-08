import { NextRequest, NextResponse } from "next/server";
import { isDraftInputCapabilityConfigured, withDraftInputCapability } from "@/lib/db";
import {
  getWorkerAuthorizationStatus,
  getWorkerOrganizationScopeStatus,
  isWorkerUuid
} from "@/lib/worker-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type DraftInputRow = {
  eligible: boolean;
  blockers: string[];
  opportunity_id: string | null;
  store_name: string | null;
  currency: string | null;
  estimated_value: string | number | null;
  checkout_abandoned_at: string | null;
  expires_at: string | null;
};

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

  if (!isDraftInputCapabilityConfigured()) {
    return NextResponse.json({ error: "Draft-input database capability is not configured" }, { status: 503 });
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
    const rows = await withDraftInputCapability(organizationId, async (client) => {
      const result = await client.query<DraftInputRow>(
        `SELECT eligible, blockers, opportunity_id, store_name, currency,
                estimated_value, checkout_abandoned_at, expires_at
         FROM public.get_worker_recovery_draft_input($1, $2, $3)`,
        [organizationId, executionId, body.lease_token]
      );
      return result.rows;
    });

    if (rows.length !== 1) {
      return NextResponse.json(
        { error: "Execution lease is stale or the workflow is not eligible for draft preparation" },
        { status: 409 }
      );
    }

    const row = rows[0];
    return NextResponse.json({
      eligible: row.eligible,
      blockers: row.blockers,
      context: {
        opportunity_id: row.opportunity_id,
        store_name: row.store_name,
        currency: row.currency,
        estimated_value: row.estimated_value,
        checkout_abandoned_at: row.checkout_abandoned_at,
        expires_at: row.expires_at
      },
      safety: {
        database_writes: false,
        external_provider_calls: false,
        customer_contact: false,
        customer_contact_pii_returned: false,
        approval_bypassed: false
      }
    }, {
      status: 200,
      headers: { "Cache-Control": "no-store" }
    });
  } catch {
    return NextResponse.json({ error: "Recovery draft input is unavailable" }, { status: 500 });
  }
}
