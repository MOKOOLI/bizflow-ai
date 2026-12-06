import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { withWebhook } from "@/lib/db";
import { decryptSecret, verifyWebhookSignature } from "@/lib/integrations/crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type RouteContext = {
  params: Promise<{ organizationId: string; connectionId: string }>;
};

export async function POST(request: Request, context: RouteContext) {
  const { organizationId, connectionId } = await context.params;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!uuid.test(organizationId) || !uuid.test(connectionId)) {
    return NextResponse.json({ error: "Unknown webhook endpoint" }, { status: 404 });
  }

  const rawBody = await request.text();
  if (!rawBody || Buffer.byteLength(rawBody, "utf8") > 512 * 1024) {
    return NextResponse.json({ error: "Invalid or oversized payload" }, { status: 413 });
  }

  let payload: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(rawBody);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return NextResponse.json({ error: "Webhook payload must be a JSON object" }, { status: 400 });
    }
    payload = parsed as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Webhook payload is not valid JSON" }, { status: 400 });
  }

  const signature =
    request.headers.get("x-shopify-hmac-sha256") ||
    request.headers.get("x-wc-webhook-signature") ||
    request.headers.get("x-bizflow-signature");

  if (!signature) {
    return NextResponse.json({ error: "Missing webhook signature" }, { status: 401 });
  }

  try {
    const result = await withWebhook(organizationId, async (client) => {
      const connectionResult = await client.query<{
        credential_ciphertext: Buffer;
        status: string;
      }>(
        `SELECT credential_ciphertext, status
         FROM store_connections
         WHERE id = $1 AND organization_id = $2 AND provider = 'custom_webhook'
         LIMIT 1`,
        [connectionId, organizationId]
      );
      const connection = connectionResult.rows[0];
      if (!connection) throw new Error("WEBHOOK_NOT_FOUND");
      if (connection.status === "revoked" || connection.status === "paused") {
        throw new Error("WEBHOOK_DISABLED");
      }

      const secret = decryptSecret(connection.credential_ciphertext);
      if (!verifyWebhookSignature(secret, rawBody, signature)) {
        throw new Error("INVALID_SIGNATURE");
      }

      const providerEventId = (
        request.headers.get("x-shopify-event-id") ||
        request.headers.get("x-wc-webhook-delivery-id") ||
        (typeof payload.id === "string" || typeof payload.id === "number" ? String(payload.id) : "") ||
        createHash("sha256").update(rawBody).digest("hex")
      ).slice(0, 250);

      const eventType = (
        request.headers.get("x-shopify-topic") ||
        request.headers.get("x-wc-webhook-topic") ||
        (typeof payload.event_type === "string" ? payload.event_type : "") ||
        (typeof payload.type === "string" ? payload.type : "") ||
        "commerce/event"
      ).slice(0, 120);

      const dateValue = payload.created_at || payload.updated_at;
      const occurredAt = dateValue ? new Date(String(dateValue)) : new Date();
      const safeOccurredAt = Number.isNaN(occurredAt.getTime()) ? new Date() : occurredAt;

      const inserted = await client.query(
        `INSERT INTO commerce_events
          (organization_id, store_connection_id, provider_event_id, event_type, occurred_at, payload)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)
         ON CONFLICT (store_connection_id, provider_event_id) DO NOTHING
         RETURNING id`,
        [organizationId, connectionId, providerEventId, eventType, safeOccurredAt, rawBody]
      );

      await client.query(
        "UPDATE store_connections SET status = 'active', last_event_at = now(), updated_at = now() WHERE id = $1 AND organization_id = $2",
        [connectionId, organizationId]
      );

      return { duplicate: inserted.rowCount === 0, eventType };
    });

    return NextResponse.json({ accepted: true, ...result }, { status: 200 });
  } catch (error) {
    const code = error instanceof Error ? error.message : "WEBHOOK_ERROR";
    if (code === "INVALID_SIGNATURE") {
      return NextResponse.json({ error: "Invalid webhook signature" }, { status: 401 });
    }
    if (code === "WEBHOOK_NOT_FOUND" || code === "WEBHOOK_DISABLED") {
      return NextResponse.json({ error: "Unknown or disabled webhook endpoint" }, { status: 404 });
    }
    return NextResponse.json({ error: "Webhook could not be processed" }, { status: 500 });
  }
}
