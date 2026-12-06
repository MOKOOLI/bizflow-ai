import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { withWebhook } from "@/lib/db";
import { decryptSecret, verifyWebhookSignature } from "@/lib/integrations/crypto";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function asText(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const text = String(value).trim();
  return text ? text.slice(0, 250) : null;
}

function asMoney(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const raw = String(value).trim();
  return /^\\d{1,12}(?:\\.\\d{1,2})?$/.test(raw) ? raw : null;
}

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
        request.headers.get("x-wc-webhook-delivery-id") ||
        (typeof payload.id === "string" || typeof payload.id === "number" ? String(payload.id) : "") ||
        createHash("sha256").update(rawBody).digest("hex")
      ).slice(0, 250);

      const eventType = (
        request.headers.get("x-wc-webhook-topic") ||
        (typeof payload.event_type === "string" ? payload.event_type : "") ||
        (typeof payload.type === "string" ? payload.type : "") ||
        "commerce/event"
      ).slice(0, 120);

      const dateValue = payload.created_at || payload.updated_at;
      const occurredAt = dateValue ? new Date(String(dateValue)) : new Date();
      const safeOccurredAt = Number.isNaN(occurredAt.getTime()) ? new Date() : occurredAt;

      // Keep the event ledger useful without duplicating billing/shipping PII.
      const storedPayload = { ...payload };
      delete storedPayload.billing;
      delete storedPayload.shipping;
      delete storedPayload.customer;

      const inserted = await client.query<{ id: string }>(
        `INSERT INTO commerce_events
          (organization_id, store_connection_id, provider_event_id, event_type, occurred_at, payload)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)
         ON CONFLICT (store_connection_id, provider_event_id) DO NOTHING
         RETURNING id`,
        [organizationId, connectionId, providerEventId, eventType, safeOccurredAt, JSON.stringify(storedPayload)]
      );

      let normalizedOrder = false;
      if (inserted.rows[0] && eventType.toLowerCase().includes("order")) {
        const externalOrderId = asText(payload.id);
        if (externalOrderId) {
          const billing = asObject(payload.billing);
          const customerExternalIdRaw = payload.customer_id;
          const customerExternalId =
            customerExternalIdRaw !== undefined && customerExternalIdRaw !== null &&
            String(customerExternalIdRaw) !== "0" ? String(customerExternalIdRaw).slice(0, 250) : null;
          const email = asText(billing.email || payload.email)?.toLowerCase() ?? null;
          const firstName = asText(billing.first_name || payload.first_name) ?? "";
          const lastName = asText(billing.last_name || payload.last_name) ?? "";
          const fullName = [firstName, lastName].filter(Boolean).join(" ").slice(0, 250) || null;
          const phone = asText(billing.phone || payload.phone);
          let customerId: string | null = null;

          if (customerExternalId) {
            const customer = await client.query<{ id: string }>(
              `INSERT INTO customers
                (organization_id, store_connection_id, external_customer_id, email_normalized, full_name, phone_e164, last_seen_at)
               VALUES ($1, $2, $3, $4, $5, $6, now())
               ON CONFLICT (organization_id, store_connection_id, external_customer_id)
                 WHERE external_customer_id IS NOT NULL
               DO UPDATE SET
                 email_normalized = COALESCE(EXCLUDED.email_normalized, customers.email_normalized),
                 full_name = COALESCE(EXCLUDED.full_name, customers.full_name),
                 phone_e164 = COALESCE(EXCLUDED.phone_e164, customers.phone_e164),
                 last_seen_at = now(),
                 updated_at = now()
               RETURNING id`,
              [organizationId, connectionId, customerExternalId, email, fullName, phone]
            );
            customerId = customer.rows[0]?.id ?? null;
          } else if (email) {
            const existing = await client.query<{ id: string }>(
              "SELECT id FROM customers WHERE organization_id = $1 AND email_normalized = $2 ORDER BY created_at ASC LIMIT 1",
              [organizationId, email]
            );
            if (existing.rows[0]) {
              customerId = existing.rows[0].id;
              await client.query(
                `UPDATE customers SET full_name = COALESCE($2, full_name),
                  phone_e164 = COALESCE($3, phone_e164), last_seen_at = now(), updated_at = now()
                 WHERE id = $1 AND organization_id = $4`,
                [customerId, fullName, phone, organizationId]
              );
            } else {
              const created = await client.query<{ id: string }>(
                `INSERT INTO customers
                  (organization_id, store_connection_id, email_normalized, full_name, phone_e164, last_seen_at)
                 VALUES ($1, $2, $3, $4, $5, now()) RETURNING id`,
                [organizationId, connectionId, email, fullName, phone]
              );
              customerId = created.rows[0]?.id ?? null;
            }
          }

          await client.query(
            "UPDATE commerce_events SET customer_id = $1 WHERE id = $2 AND organization_id = $3",
            [customerId, inserted.rows[0].id, organizationId]
          );

          const currencyRaw = asText(payload.currency);
          const currency = currencyRaw && /^[A-Za-z]{3}$/.test(currencyRaw) ? currencyRaw.toUpperCase() : null;
          const orderStatus = (asText(payload.status) ?? "unknown").toLowerCase().slice(0, 80);
          const placedRaw = asText(payload.date_created);
          const updatedRaw = asText(payload.date_modified);
          const placedAt = placedRaw && !Number.isNaN(Date.parse(placedRaw)) ? new Date(placedRaw) : safeOccurredAt;
          const sourceUpdatedAt = updatedRaw && !Number.isNaN(Date.parse(updatedRaw)) ? new Date(updatedRaw) : null;

          await client.query(
            `INSERT INTO commerce_orders
              (organization_id, store_connection_id, customer_id, source_event_id, external_order_id,
               order_status, currency, total_amount, subtotal_amount, tax_amount, shipping_amount,
               discount_amount, placed_at, source_updated_at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
             ON CONFLICT (organization_id, store_connection_id, external_order_id)
             DO UPDATE SET
               customer_id = COALESCE(EXCLUDED.customer_id, commerce_orders.customer_id),
               source_event_id = EXCLUDED.source_event_id,
               order_status = EXCLUDED.order_status,
               currency = COALESCE(EXCLUDED.currency, commerce_orders.currency),
               total_amount = COALESCE(EXCLUDED.total_amount, commerce_orders.total_amount),
               subtotal_amount = COALESCE(EXCLUDED.subtotal_amount, commerce_orders.subtotal_amount),
               tax_amount = COALESCE(EXCLUDED.tax_amount, commerce_orders.tax_amount),
               shipping_amount = COALESCE(EXCLUDED.shipping_amount, commerce_orders.shipping_amount),
               discount_amount = COALESCE(EXCLUDED.discount_amount, commerce_orders.discount_amount),
               placed_at = COALESCE(EXCLUDED.placed_at, commerce_orders.placed_at),
               source_updated_at = COALESCE(EXCLUDED.source_updated_at, commerce_orders.source_updated_at),
               updated_at = now()`,
            [
              organizationId, connectionId, customerId, inserted.rows[0].id, externalOrderId,
              orderStatus, currency, asMoney(payload.total), asMoney(payload.total ? payload.total : null),
              asMoney(payload.total_tax), asMoney(payload.shipping_total), asMoney(payload.discount_total),
              placedAt, sourceUpdatedAt
            ]
          );
          normalizedOrder = true;
        }
      }

      await client.query(
        "UPDATE store_connections SET status = 'active', last_event_at = now(), updated_at = now() WHERE id = $1 AND organization_id = $2",
        [connectionId, organizationId]
      );

      return { duplicate: inserted.rowCount === 0, eventType, normalizedOrder };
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
