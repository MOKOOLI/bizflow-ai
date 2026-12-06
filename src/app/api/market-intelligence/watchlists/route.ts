import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth/server";
import { query, withTenant } from "@/lib/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Account = { id: string; primary_organization_id: string | null };
type WatchlistRow = {
  id: string;
  term: string;
  active: boolean;
  created_at: string;
  updated_at: string;
};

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

export async function GET() {
  try {
    const workspace = await getWorkspace();
    if ("error" in workspace) {
      return NextResponse.json({ error: workspace.error }, { status: workspace.status });
    }

    const items = await withTenant(workspace.userId, workspace.organizationId, async (client) => {
      const result = await client.query<WatchlistRow>(
        `SELECT id, term, active, created_at, updated_at
         FROM market_watchlists
         WHERE organization_id = $1 AND active = true
         ORDER BY created_at DESC
         LIMIT 50`,
        [workspace.organizationId]
      );
      return result.rows;
    });

    return NextResponse.json({ items }, {
      headers: { "Cache-Control": "private, no-store, max-age=0" }
    });
  } catch {
    return NextResponse.json({ error: "Unable to load your market watchlist." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const workspace = await getWorkspace();
    if ("error" in workspace) {
      return NextResponse.json({ error: workspace.error }, { status: workspace.status });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "A valid JSON body is required." }, { status: 400 });
    }
    const rawTerm = typeof body === "object" && body !== null && "term" in body
      ? (body as { term?: unknown }).term
      : null;
    if (typeof rawTerm !== "string") {
      return NextResponse.json({ error: "Watchlist term must be text." }, { status: 400 });
    }

    const term = rawTerm.replace(/[<>\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 120);
    const normalizedTerm = term.toLocaleLowerCase("en-US");
    if (term.length < 3) {
      return NextResponse.json({ error: "Enter at least 3 characters." }, { status: 400 });
    }

    const item = await withTenant(workspace.userId, workspace.organizationId, async (client) => {
      const membership = await client.query<{ role: string }>(
        "SELECT role FROM organization_memberships WHERE organization_id = $1 AND user_id = $2 LIMIT 1",
        [workspace.organizationId, workspace.userId]
      );
      if (!membership.rows[0] || membership.rows[0].role === "viewer") {
        throw new Error("WATCHLIST_WRITE_FORBIDDEN");
      }
      const result = await client.query<WatchlistRow>(
        `INSERT INTO market_watchlists (organization_id, term, normalized_term, created_by)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (organization_id, normalized_term) WHERE active = true
         DO UPDATE SET term = EXCLUDED.term, updated_at = now()
         RETURNING id, term, active, created_at, updated_at`,
        [workspace.organizationId, term, normalizedTerm, workspace.userId]
      );
      return result.rows[0];
    });

    return NextResponse.json({ item }, { status: 201, headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    if (error instanceof Error && error.message === "WATCHLIST_WRITE_FORBIDDEN") {
      return NextResponse.json({ error: "Your workspace role cannot edit watchlists." }, { status: 403 });
    }
    return NextResponse.json({ error: "Unable to save this watchlist item." }, { status: 500 });
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const workspace = await getWorkspace();
    if ("error" in workspace) {
      return NextResponse.json({ error: workspace.error }, { status: workspace.status });
    }
    const id = request.nextUrl.searchParams.get("id") ?? "";
    if (!/^[0-9a-f-]{36}$/i.test(id)) {
      return NextResponse.json({ error: "A valid watchlist item ID is required." }, { status: 400 });
    }

    const removed = await withTenant(workspace.userId, workspace.organizationId, async (client) => {
      const membership = await client.query<{ role: string }>(
        "SELECT role FROM organization_memberships WHERE organization_id = $1 AND user_id = $2 LIMIT 1",
        [workspace.organizationId, workspace.userId]
      );
      if (!membership.rows[0] || membership.rows[0].role === "viewer") {
        throw new Error("WATCHLIST_WRITE_FORBIDDEN");
      }
      const result = await client.query(
        `UPDATE market_watchlists
         SET active = false, updated_at = now()
         WHERE id = $1 AND organization_id = $2 AND active = true
         RETURNING id`,
        [id, workspace.organizationId]
      );
      return result.rowCount === 1;
    });

    if (!removed) return NextResponse.json({ error: "Watchlist item not found." }, { status: 404 });
    return NextResponse.json({ success: true });
  } catch (error) {
    if (error instanceof Error && error.message === "WATCHLIST_WRITE_FORBIDDEN") {
      return NextResponse.json({ error: "Your workspace role cannot edit watchlists." }, { status: 403 });
    }
    return NextResponse.json({ error: "Unable to remove this watchlist item." }, { status: 500 });
  }
}
