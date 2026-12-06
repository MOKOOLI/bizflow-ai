import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth/server";
import { query, withTenant } from "@/lib/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Account = { id: string; primary_organization_id: string | null };
type PlanStatus = "proposed" | "approved" | "rejected" | "completed";

async function getWorkspace() {
  const { data: session } = await auth.getSession();
  if (!session?.user?.id) return { error: "Unauthorized", status: 401 as const };
  const [account] = await query<Account>`
    SELECT id, primary_organization_id FROM app_users
    WHERE auth_subject = ${session.user.id} LIMIT 1
  `;
  if (!account?.primary_organization_id) return { error: "Workspace setup required", status: 403 as const };
  return { userId: account.id, organizationId: account.primary_organization_id };
}

async function canManage(userId: string, organizationId: string) {
  return withTenant(userId, organizationId, async (client) => {
    const result = await client.query<{ role: string }>(
      "SELECT role FROM organization_memberships WHERE organization_id = $1 AND user_id = $2 LIMIT 1",
      [organizationId, userId]
    );
    return Boolean(result.rows[0] && result.rows[0].role !== "viewer");
  });
}

export async function GET() {
  try {
    const workspace = await getWorkspace();
    if ("error" in workspace) return NextResponse.json({ error: workspace.error }, { status: workspace.status });
    const items = await withTenant(workspace.userId, workspace.organizationId, async (client) => {
      const result = await client.query(
        `SELECT p.id, p.signal_id, p.title, p.recommended_action, p.rationale,
                p.impact_hypothesis, p.status, p.created_at, p.reviewed_at,
                p.review_note, s.title AS signal_title, s.canonical_url,
                s.publisher, s.impact AS signal_impact
         FROM business_action_plans p
         JOIN market_signals s
           ON s.id = p.signal_id AND s.organization_id = p.organization_id
         WHERE p.organization_id = $1
         ORDER BY p.created_at DESC LIMIT 50`,
        [workspace.organizationId]
      );
      return result.rows;
    });
    return NextResponse.json({ items }, { headers: { "Cache-Control": "private, no-store, max-age=0" } });
  } catch {
    return NextResponse.json({ error: "Unable to load business action plans." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const workspace = await getWorkspace();
    if ("error" in workspace) return NextResponse.json({ error: workspace.error }, { status: workspace.status });
    if (!await canManage(workspace.userId, workspace.organizationId)) {
      return NextResponse.json({ error: "Your workspace role cannot create action plans." }, { status: 403 });
    }
    let body: unknown;
    try { body = await request.json(); } catch {
      return NextResponse.json({ error: "A valid JSON body is required." }, { status: 400 });
    }
    const input = body as Record<string, unknown>;
    const signalId = typeof input.signalId === "string" ? input.signalId : "";
    const title = typeof input.title === "string" ? input.title.trim().slice(0, 180) : "";
    const action = typeof input.recommendedAction === "string" ? input.recommendedAction.trim().slice(0, 2000) : "";
    const rationale = typeof input.rationale === "string" ? input.rationale.trim().slice(0, 1200) : "";
    const impact = typeof input.impactHypothesis === "string" ? input.impactHypothesis.trim().slice(0, 600) : null;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(signalId)) {
      return NextResponse.json({ error: "A valid source signal ID is required." }, { status: 400 });
    }
    if (title.length < 3 || action.length < 10 || rationale.length < 10) {
      return NextResponse.json({ error: "Title, recommended action, and rationale are required." }, { status: 400 });
    }
    const item = await withTenant(workspace.userId, workspace.organizationId, async (client) => {
      const signal = await client.query(
        "SELECT id FROM market_signals WHERE id = $1 AND organization_id = $2 AND review_status = 'watching' LIMIT 1",
        [signalId, workspace.organizationId]
      );
      if (!signal.rows[0]) return null;
      const result = await client.query(
        `INSERT INTO business_action_plans
          (organization_id, signal_id, created_by, title, recommended_action, rationale, impact_hypothesis)
         VALUES ($1, $2, $3, $4, $5, $6, $7)
         RETURNING id, signal_id, title, recommended_action, rationale, impact_hypothesis, status, created_at`,
        [workspace.organizationId, signalId, workspace.userId, title, action, rationale, impact || null]
      );
      return result.rows[0];
    });
    if (!item) return NextResponse.json({ error: "Only a signal marked Watching can become an action plan." }, { status: 409 });
    return NextResponse.json({ item }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "Unable to create this action plan." }, { status: 500 });
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const workspace = await getWorkspace();
    if ("error" in workspace) return NextResponse.json({ error: workspace.error }, { status: workspace.status });
    if (!await canManage(workspace.userId, workspace.organizationId)) {
      return NextResponse.json({ error: "Your workspace role cannot review action plans." }, { status: 403 });
    }
    let body: unknown;
    try { body = await request.json(); } catch {
      return NextResponse.json({ error: "A valid JSON body is required." }, { status: 400 });
    }
    const input = body as Record<string, unknown>;
    const id = typeof input.id === "string" ? input.id : "";
    const status = input.status as PlanStatus;
    const note = typeof input.note === "string" ? input.note.trim().slice(0, 1000) : null;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)
      || !["approved", "rejected", "completed"].includes(status)) {
      return NextResponse.json({ error: "A valid plan ID and review status are required." }, { status: 400 });
    }
    const item = await withTenant(workspace.userId, workspace.organizationId, async (client) => {
      const result = await client.query(
        `UPDATE business_action_plans
         SET status = $1, reviewed_by = $2, reviewed_at = now(), review_note = $3, updated_at = now()
         WHERE id = $4 AND organization_id = $5
         RETURNING id, status, reviewed_at, review_note`,
        [status, workspace.userId, note, id, workspace.organizationId]
      );
      return result.rows[0] ?? null;
    });
    if (!item) return NextResponse.json({ error: "Action plan not found." }, { status: 404 });
    return NextResponse.json({ item }, { headers: { "Cache-Control": "private, no-store" } });
  } catch {
    return NextResponse.json({ error: "Unable to update action plan review." }, { status: 500 });
  }
}
