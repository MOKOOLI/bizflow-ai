import { NextResponse } from "next/server";
import { auth } from "@/lib/auth/server";
import { query, withTenant } from "@/lib/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET() {
  try {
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
      return NextResponse.json({ error: "Workspace setup required" }, { status: 403 });
    }

    const items = await withTenant(account.id, account.primary_organization_id, async (client) => {
      const result = await client.query<{
        id: string;
        display_name: string;
        provider: string;
        status: string;
        last_event_at: string | null;
        created_at: string;
        event_count: string;
        latest_event_type: string | null;
        latest_event_at: string | null;
        invalid_signature_count: string;
        duplicate_delivery_count: string;
        last_invalid_signature_at: string | null;
        last_duplicate_delivery_at: string | null;
      }>(
        `SELECT sc.id, sc.display_name, sc.provider, sc.status, sc.last_event_at, sc.created_at,
                COALESCE(events.event_count, 0)::text AS event_count,
                sc.invalid_signature_count::text AS invalid_signature_count,
                sc.duplicate_delivery_count::text AS duplicate_delivery_count,
                sc.last_invalid_signature_at, sc.last_duplicate_delivery_at,
                events.latest_event_type, events.latest_event_at
         FROM store_connections sc
         LEFT JOIN LATERAL (
           SELECT COUNT(*) AS event_count,
                  (array_agg(ce.event_type ORDER BY ce.occurred_at DESC, ce.id DESC))[1] AS latest_event_type,
                  MAX(ce.occurred_at) AS latest_event_at
           FROM commerce_events ce
           WHERE ce.organization_id = sc.organization_id
             AND ce.store_connection_id = sc.id
         ) events ON true
         ORDER BY sc.created_at DESC
         LIMIT 100`
      );
      return result.rows;
    });

    return NextResponse.json({ items }, {
      headers: { "Cache-Control": "private, no-store, max-age=0" }
    });
  } catch {
    return NextResponse.json({ error: "Unable to load integration health." }, { status: 500 });
  }
}
