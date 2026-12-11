import { NextResponse } from "next/server";
import { auth } from "@/lib/auth/server";
import { query, withTenant } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ connectionId: string }> };

export async function DELETE(request: Request, context: RouteContext) {
  const requestOrigin = request.headers.get("origin");
  const appOrigin = new URL(request.url).origin;
  if (!requestOrigin || requestOrigin !== appOrigin) {
    return NextResponse.json({ error: "Invalid request origin" }, { status: 403 });
  }

  const { connectionId } = await context.params;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!uuid.test(connectionId)) {
    return NextResponse.json({ error: "Connection not found" }, { status: 404 });
  }

  const { data: session } = await auth.getSession();
  if (!session?.user?.id) {
    return NextResponse.json({ error: "Authentication required" }, { status: 401 });
  }

  const [account] = await query<{ id: string; primary_organization_id: string | null }>`
    SELECT id, primary_organization_id
    FROM app_users
    WHERE auth_subject = ${session.user.id}
    LIMIT 1
  `;
  if (!account?.primary_organization_id) {
    return NextResponse.json({ error: "Workspace not found" }, { status: 404 });
  }

  try {
    const result = await withTenant(account.id, account.primary_organization_id, async (client) => {
      const membership = await client.query<{ role: string }>(
        "SELECT role FROM organization_memberships WHERE organization_id = $1 AND user_id = $2 LIMIT 1",
        [account.primary_organization_id, account.id]
      );
      if (!["owner", "admin"].includes(membership.rows[0]?.role ?? "")) {
        return { forbidden: true as const, revoked: false };
      }

      const updated = await client.query(
        `UPDATE store_connections
         SET status = 'revoked',
             credential_ciphertext = NULL,
             credential_key_version = NULL,
             tracking_token_hash = NULL,
             allowed_origins = '{}',
             updated_at = now()
         WHERE id = $1
           AND organization_id = $2
           AND provider = 'custom_webhook'
           AND status <> 'revoked'`,
        [connectionId, account.primary_organization_id]
      );

      if (updated.rowCount === 1) {
        await client.query(
          `INSERT INTO audit_logs
             (organization_id, actor_user_id, action, target_type, target_id, outcome, metadata)
           VALUES ($1, $2, 'commerce_webhook.revoked', 'store_connection', $3, 'success', $4::jsonb)`,
          [
            account.primary_organization_id,
            account.id,
            connectionId,
            JSON.stringify({ provider: "custom_webhook" })
          ]
        );
        return { forbidden: false as const, revoked: true };
      }
      const existing = await client.query<{ status: string }>(
        "SELECT status FROM store_connections WHERE id = $1 AND organization_id = $2 AND provider = 'custom_webhook' LIMIT 1",
        [connectionId, account.primary_organization_id]
      );
      return { forbidden: false as const, revoked: existing.rows[0]?.status === "revoked", found: Boolean(existing.rows[0]) };
    });

    if (result.forbidden) {
      return NextResponse.json({ error: "Only workspace owners and admins can revoke connections" }, { status: 403 });
    }
    if ("found" in result && !result.found) {
      return NextResponse.json({ error: "Connection not found" }, { status: 404 });
    }
    return NextResponse.json({ revoked: result.revoked });
  } catch {
    return NextResponse.json({ error: "Could not revoke connection" }, { status: 500 });
  }
}
