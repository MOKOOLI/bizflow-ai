import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth/server";
import { query, withTenant } from "@/lib/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Account = { id: string; primary_organization_id: string | null };
type ReviewStatus = "new" | "watching" | "dismissed" | "actioned";
const allowedStatuses = new Set<ReviewStatus>(["new", "watching", "dismissed", "actioned"]);

async function getWorkspace() {
  const { data: session } = await auth.getSession();
  if (!session?.user?.id) return { error: "Unauthorized", status: 401 as const };
  const [account] = await query<Account>`
    SELECT id, primary_organization_id
    FROM app_users
    WHERE auth_subject = ${session.user.id}
    LIMIT 1
  `;
  if (!account?.primary_organization_id) {
    return { error: "Workspace setup required", status: 403 as const };
  }
  return { userId: account.id, organizationId: account.primary_organization_id };
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ id: string }> }) {
  try {
    const workspace = await getWorkspace();
    if ("error" in workspace) {
      return NextResponse.json({ error: workspace.error }, { status: workspace.status });
    }

    const origin = request.headers.get("origin");
    if (origin) {
      try {
        if (new URL(origin).origin !== request.nextUrl.origin) {
          return NextResponse.json({ error: "Cross-origin review requests are not allowed." }, { status: 403 });
        }
      } catch {
        return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
      }
    }

    const { id } = await context.params;
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
      return NextResponse.json({ error: "A valid signal ID is required." }, { status: 400 });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "A valid JSON body is required." }, { status: 400 });
    }
    if (typeof body !== "object" || body === null) {
      return NextResponse.json({ error: "Review details are required." }, { status: 400 });
    }
    const input = body as { status?: unknown; note?: unknown };
    if (typeof input.status !== "string" || !allowedStatuses.has(input.status as ReviewStatus)) {
      return NextResponse.json({ error: "Choose a valid review status." }, { status: 400 });
    }
    if (input.note !== undefined && input.note !== null && typeof input.note !== "string") {
      return NextResponse.json({ error: "Review note must be text." }, { status: 400 });
    }
    const note = typeof input.note === "string"
      ? input.note.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, 1000) || null
      : null;

    const updated = await withTenant(workspace.userId, workspace.organizationId, async (client) => {
      const membership = await client.query<{ role: string }>(
        "SELECT role FROM organization_memberships WHERE organization_id = $1 AND user_id = $2 LIMIT 1",
        [workspace.organizationId, workspace.userId]
      );
      if (!membership.rows[0] || membership.rows[0].role === "viewer") {
        throw new Error("SIGNAL_REVIEW_FORBIDDEN");
      }
      const result = await client.query(
        `UPDATE market_signals
         SET review_status = $1, reviewed_by = $2, reviewed_at = now(), review_note = $3, updated_at = now()
         WHERE id = $4 AND organization_id = $5
         RETURNING id, review_status, reviewed_by, reviewed_at, review_note`,
        [input.status, workspace.userId, note, id, workspace.organizationId]
      );
      return result.rows[0] ?? null;
    });

    if (!updated) return NextResponse.json({ error: "Signal not found." }, { status: 404 });
    return NextResponse.json({ item: updated }, {
      headers: { "Cache-Control": "private, no-store, max-age=0" }
    });
  } catch (error) {
    if (error instanceof Error && error.message === "SIGNAL_REVIEW_FORBIDDEN") {
      return NextResponse.json({ error: "Your workspace role cannot review market signals." }, { status: 403 });
    }
    return NextResponse.json({ error: "Unable to update this signal review." }, { status: 500 });
  }
}
