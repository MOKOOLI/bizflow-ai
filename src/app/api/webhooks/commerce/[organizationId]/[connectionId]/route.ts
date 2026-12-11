import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { withWebhook } from "@/lib/db";
import { decryptSecret, verifyWebhookSignature } from "@/lib/integrations/crypto";
import { stripSensitiveWebhookFields } from "@/lib/integrations/webhook-payload";
import { normalizeExternalCustomerId } from "@/lib/integrations/customer-identity";
import { hashRecoveryDraft } from "@/lib/recovery-draft";
import { isPaidCommerceOrderStatus } from "@/lib/integrations/order-status";
import { isSupportedWorkflowTrigger, isWorkflowDefinitionV1 } from "@/lib/workflow-definition";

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
  return /^\d{1,12}(?:\.\d{1,4})?$/.test(raw) ? raw : null;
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

  const maxBodyBytes = 512 * 1024;
  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (Number.isFinite(declaredLength) && declaredLength > maxBodyBytes) {
    return NextResponse.json({ error: "Invalid or oversized payload" }, { status: 413 });
  }

  // Read incrementally and stop as soon as the cap is exceeded. request.text()
  // buffers the entire body before checking its size, which is too late to
  // protect this public webhook endpoint from oversized requests.
  let rawBody = "";
  const reader = request.body?.getReader();
  if (reader) {
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        totalBytes += value.byteLength;
        if (totalBytes > maxBodyBytes) {
          await reader.cancel();
          return NextResponse.json({ error: "Invalid or oversized payload" }, { status: 413 });
        }
        chunks.push(value);
      }
    } catch {
      return NextResponse.json({ error: "Unable to read webhook payload" }, { status: 400 });
    } finally {
      reader.releaseLock();
    }

    const bytes = new Uint8Array(totalBytes);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }
    try {
      rawBody = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      return NextResponse.json({ error: "Webhook payload is not valid UTF-8" }, { status: 400 });
    }
  }

  if (!rawBody) {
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
         LIMIT 1
         FOR UPDATE`,
        [connectionId, organizationId]
      );
      const connection = connectionResult.rows[0];
      if (!connection) throw new Error("WEBHOOK_NOT_FOUND");
      if (connection.status === "revoked" || connection.status === "paused") {
        throw new Error("WEBHOOK_DISABLED");
      }

      const secret = decryptSecret(connection.credential_ciphertext);
      if (!verifyWebhookSignature(secret, rawBody, signature)) {
        // Keep only an aggregate counter; never persist the untrusted payload or signature.
        await client.query(
          `UPDATE store_connections
           SET invalid_signature_count = invalid_signature_count + 1,
               last_invalid_signature_at = now(),
               updated_at = now()
           WHERE id = $1 AND organization_id = $2`,
          [connectionId, organizationId]
        );
        return {
          invalidSignature: true as const,
          duplicate: false,
          eventType: "",
          normalizedOrder: false,
          recoveredOpportunity: false
        };
      }

      const providerEventId = (
        request.headers.get("x-wc-webhook-delivery-id") ||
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

      // Keep event facts for debugging without duplicating customer PII.
      const storedPayload = stripSensitiveWebhookFields(payload);

      const inserted = await client.query<{ id: string }>(
        `INSERT INTO commerce_events
          (organization_id, store_connection_id, provider_event_id, event_type, occurred_at, payload)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb)
         ON CONFLICT (store_connection_id, provider_event_id) DO NOTHING
         RETURNING id`,
        [organizationId, connectionId, providerEventId, eventType, safeOccurredAt, JSON.stringify(storedPayload)]
      );

      const isDuplicate = inserted.rowCount === 0;
      if (isDuplicate) {
        await client.query(
          `UPDATE store_connections
           SET duplicate_delivery_count = duplicate_delivery_count + 1,
               last_duplicate_delivery_at = now(),
               updated_at = now()
           WHERE id = $1 AND organization_id = $2`,
          [connectionId, organizationId]
        );
      }

      // Expire stale recovery opportunities and close their pending human approvals.
      // This lazy, tenant-scoped sweep runs only after a trusted event is authenticated.
      await client.query(
        `WITH expired_opportunities AS (
           UPDATE revenue_opportunities
           SET status = 'expired', updated_at = now()
           WHERE organization_id = $1
             AND status IN ('open', 'consent_required', 'approval_pending', 'approved_not_sent')
             AND expires_at <= now()
           RETURNING id
         ), expired_approvals AS (
           UPDATE approval_requests ar
           SET status = 'expired',
               decided_at = now(),
               decision_note = 'Recovery opportunity expired before any outbound action.'
           WHERE ar.organization_id = $1
             AND ar.status IN ('pending', 'approved')
             AND ar.action_payload->>'opportunity_id' IN (
               SELECT id::text FROM expired_opportunities
             )
           RETURNING ar.workflow_execution_id
         ), expired_steps AS (
           UPDATE workflow_execution_steps step
           SET status = 'cancelled',
               finished_at = now(),
               error_code = 'OPPORTUNITY_EXPIRED',
               error_message = 'Recovery opportunity expired before any outbound recovery action.',
               result_snapshot = COALESCE(step.result_snapshot, '{}'::jsonb) ||
                 jsonb_build_object('invalidated_by', 'opportunity_expired'),
               updated_at = now()
           FROM expired_approvals ea
           WHERE step.organization_id = $1
             AND step.workflow_execution_id = ea.workflow_execution_id
             AND step.step_key = 'request_human_approval'
             AND step.status IN ('waiting_approval', 'succeeded')
           RETURNING step.id
         )
         UPDATE workflow_executions we
         SET status = 'cancelled',
             finished_at = now(),
             error_code = 'OPPORTUNITY_EXPIRED',
             error_message = 'Recovery opportunity expired before any outbound recovery action.'
         FROM expired_approvals ea
         WHERE we.id = ea.workflow_execution_id
           AND we.organization_id = $1
           AND we.status IN ('waiting_approval', 'succeeded')`,
        [organizationId]
      );

      let normalizedOrder = false;
      let recoveredOpportunity = false;
      if (inserted.rows[0] && eventType.toLowerCase().includes("order")) {
        const externalOrderId = asText(payload.id);
        if (externalOrderId) {
          const billing = asObject(payload.billing);
          const customerExternalId = normalizeExternalCustomerId(payload.customer_id);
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
              "SELECT id FROM customers WHERE organization_id = $1 AND store_connection_id = $2 AND email_normalized = $3 ORDER BY created_at ASC LIMIT 1",
              [organizationId, connectionId, email]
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
              orderStatus, currency, asMoney(payload.total), asMoney(payload.subtotal),
              asMoney(payload.total_tax), asMoney(payload.shipping_total), asMoney(payload.discount_total),
              placedAt, sourceUpdatedAt
            ]
          );
          // Attribute at most one eligible, most-recent abandoned checkout to this order.
          // This is an operational 72-hour customer match, not proof of causal lift.
          // A created/pending/on-hold order is not recovered revenue. Only WooCommerce
          // payment-confirmed states may close an eligible checkout opportunity.
          if (customerId && isPaidCommerceOrderStatus(orderStatus)) {
            const recovered = await client.query<{ id: string }>(
              `WITH matched_order AS (
                 SELECT id FROM commerce_orders
                 WHERE organization_id = $1 AND store_connection_id = $2 AND external_order_id = $3
                 LIMIT 1
               ), candidate AS (
                 SELECT id FROM revenue_opportunities
                 WHERE organization_id = $1 AND store_connection_id = $2
                   AND customer_id = $4
                   AND status IN ('open', 'consent_required', 'approval_pending', 'approved_not_sent')
                   AND opened_at <= $5 AND expires_at >= $5
                   AND recovered_order_id IS NULL
                 ORDER BY opened_at DESC
                 LIMIT 1
                 FOR UPDATE
               ), recovered_opportunity AS (
                 UPDATE revenue_opportunities ro
                 SET status = 'recovered',
                     recovered_order_id = matched_order.id,
                     recovered_at = $5,
                     updated_at = now()
                 FROM candidate, matched_order
                 WHERE ro.id = candidate.id
                 RETURNING ro.id
               ), cancelled_approvals AS (
                 UPDATE approval_requests ar
                 SET status = 'cancelled',
                     decided_at = now(),
                     decision_note = 'Checkout converted to a paid order before any outbound action.'
                 WHERE ar.organization_id = $1
                   AND ar.status IN ('pending', 'approved')
                   AND ar.action_payload->>'opportunity_id' IN (
                     SELECT id::text FROM recovered_opportunity
                   )
                 RETURNING ar.workflow_execution_id
               ), cancelled_steps AS (
                 UPDATE workflow_execution_steps step
                 SET status = 'cancelled',
                     finished_at = now(),
                     error_code = 'CHECKOUT_RECOVERED',
                     error_message = 'Checkout converted before any outbound recovery action.',
                     result_snapshot = COALESCE(step.result_snapshot, '{}'::jsonb) ||
                       jsonb_build_object('invalidated_by', 'paid_order'),
                     updated_at = now()
                 FROM cancelled_approvals ca
                 WHERE step.organization_id = $1
                   AND step.workflow_execution_id = ca.workflow_execution_id
                   AND step.step_key = 'request_human_approval'
                   AND step.status IN ('waiting_approval', 'succeeded')
                 RETURNING step.id
               ), cancelled_executions AS (
                 UPDATE workflow_executions we
                 SET status = 'cancelled',
                     finished_at = now(),
                     error_code = 'CHECKOUT_RECOVERED',
                     error_message = 'Checkout converted before any outbound recovery action.'
                 FROM cancelled_approvals ca
                 WHERE we.id = ca.workflow_execution_id
                   AND we.organization_id = $1
                   AND we.status IN ('waiting_approval', 'succeeded')
                 RETURNING we.id
               )
               SELECT id FROM recovered_opportunity`,
              [organizationId, connectionId, externalOrderId, customerId, placedAt]
            );
            recoveredOpportunity = recovered.rows.length > 0;
          }
          normalizedOrder = true;
        }
      }

      // Only an explicit abandoned-checkout event creates a recovery opportunity.
      // WooCommerce does not emit this event natively; a compatible cart-tracking
      // integration must send it through this signed endpoint.
      if (inserted.rows[0] && eventType.toLowerCase().includes("abandoned")) {
        const checkoutId = asText(payload.checkout_id || payload.cart_id || payload.id);
        const amount = asMoney(payload.total || payload.total_price || payload.amount);
        const currencyRaw = asText(payload.currency);
        const currency = currencyRaw && /^[A-Za-z]{3}$/.test(currencyRaw) ? currencyRaw.toUpperCase() : null;
        const customerExternalId = normalizeExternalCustomerId(payload.customer_id);
        const customerEmail = asText(payload.email || asObject(payload.billing).email)?.toLowerCase() ?? null;
        let opportunityCustomerId: string | null = null;

        // Persist an identity record for first-time guest checkouts so a later
        // order from the same store can be matched. The consent default remains
        // 'unknown'; this never grants permission to contact the customer.
        if (customerExternalId) {
          const customer = await client.query<{ id: string }>(
            `INSERT INTO customers
              (organization_id, store_connection_id, external_customer_id, email_normalized, last_seen_at)
             VALUES ($1, $2, $3, $4, now())
             ON CONFLICT (organization_id, store_connection_id, external_customer_id)
               WHERE external_customer_id IS NOT NULL
             DO UPDATE SET
               email_normalized = COALESCE(EXCLUDED.email_normalized, customers.email_normalized),
               last_seen_at = now(),
               updated_at = now()
             RETURNING id`,
            [organizationId, connectionId, customerExternalId, customerEmail]
          );
          opportunityCustomerId = customer.rows[0]?.id ?? null;
        } else if (customerEmail) {
          const byEmail = await client.query<{ id: string }>(
            `SELECT id FROM customers
             WHERE organization_id = $1 AND store_connection_id = $2
               AND email_normalized = $3
             ORDER BY created_at ASC LIMIT 1`,
            [organizationId, connectionId, customerEmail]
          );
          if (byEmail.rows[0]) {
            opportunityCustomerId = byEmail.rows[0].id;
            await client.query(
              "UPDATE customers SET last_seen_at = now(), updated_at = now() WHERE id = $1 AND organization_id = $2",
              [opportunityCustomerId, organizationId]
            );
          } else {
            const created = await client.query<{ id: string }>(
              `INSERT INTO customers
                (organization_id, store_connection_id, email_normalized, last_seen_at)
               VALUES ($1, $2, $3, now()) RETURNING id`,
              [organizationId, connectionId, customerEmail]
            );
            opportunityCustomerId = created.rows[0]?.id ?? null;
          }
        }

        if (opportunityCustomerId) {
          await client.query(
            "UPDATE commerce_events SET customer_id = $1 WHERE id = $2 AND organization_id = $3",
            [opportunityCustomerId, inserted.rows[0].id, organizationId]
          );
        }

        let customerName: string | null = null;
        let consent = "unknown";
        let hasEmailAddress = false;
        let emailSuppressed = false;
        if (opportunityCustomerId) {
          const customer = await client.query<{
            full_name: string | null;
            marketing_consent: string;
            email_normalized: string | null;
          }>(
            "SELECT full_name, marketing_consent, email_normalized FROM customers WHERE id = $1 AND organization_id = $2 LIMIT 1",
            [opportunityCustomerId, organizationId]
          );
          customerName = customer.rows[0]?.full_name ?? null;
          consent = customer.rows[0]?.marketing_consent ?? "unknown";
          hasEmailAddress = Boolean(customer.rows[0]?.email_normalized);
          const suppression = await client.query<{ suppressed: boolean }>(
            `SELECT EXISTS (
               SELECT 1 FROM customer_contact_suppressions
               WHERE organization_id = $1 AND customer_id = $2
                 AND channel = 'email' AND lifted_at IS NULL
             ) AS suppressed`,
            [organizationId, opportunityCustomerId]
          );
          emailSuppressed = suppression.rows[0]?.suppressed === true;
        }

        // A historical marketing-consent flag is not sufficient by itself:
        // the customer must have an email address and no active email suppression.
        const emailEligible = consent === "granted" && hasEmailAddress && !emailSuppressed;
        const draft = emailEligible
          ? `Hi${customerName ? ` ${customerName.split(" ")[0]}` : ""}, you still have items waiting in your checkout. If you'd like to complete your purchase, you can return to your cart whenever it suits you.`
          : null;
        const opportunityStatus = emailEligible ? "approval_pending" : "consent_required";
        const draftVersion = 1;
        const draftHash = draft ? hashRecoveryDraft(draft) : null;

        const opportunity = await client.query<{ id: string }>(
          `INSERT INTO revenue_opportunities
            (organization_id, store_connection_id, customer_id, source_event_id, external_checkout_id,
             status, currency, estimated_value, draft_message, draft_version)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
           ON CONFLICT (source_event_id) DO NOTHING
           RETURNING id`,
          [organizationId, connectionId, opportunityCustomerId, inserted.rows[0].id, checkoutId,
           opportunityStatus, currency, amount, draft, draftVersion]
        );

        if (opportunity.rows[0] && emailEligible && draft && draftHash) {
          const workflowTrigger = "commerce.checkout_abandoned";
          const workflowDefinition = {
            schema_version: 1,
            approval_required: true,
            outbound_enabled: false,
            attribution_window_hours: 72,
            steps: [
              { key: "prepare_recovery_draft", type: "prepare_recovery_draft" },
              { key: "request_human_approval", type: "request_human_approval" }
            ]
          };
          if (!isSupportedWorkflowTrigger(workflowTrigger) || !isWorkflowDefinitionV1(workflowDefinition)) {
            throw new Error("Unsupported recovery workflow definition");
          }

          const workflow = await client.query<{ id: string }>(
            `INSERT INTO workflows
              (organization_id, name, workflow_key, description, trigger_type, status, definition)
             VALUES ($1, 'Abandoned checkout recovery', 'abandoned_checkout_recovery',
               'Prepare a consent-aware recovery draft and require human approval before any outbound action.',
               $2, 'active', $3::jsonb)
             ON CONFLICT (organization_id, workflow_key) DO UPDATE SET
               trigger_type = EXCLUDED.trigger_type,
               definition = EXCLUDED.definition,
               updated_at = now()
             RETURNING id`,
            [organizationId, workflowTrigger, JSON.stringify(workflowDefinition)]
          );
          let workflowId = workflow.rows[0]?.id;
          if (!workflowId) {
            const existingWorkflow = await client.query<{ id: string }>(
              "SELECT id FROM workflows WHERE organization_id = $1 AND workflow_key = 'abandoned_checkout_recovery' LIMIT 1",
              [organizationId]
            );
            workflowId = existingWorkflow.rows[0]?.id;
          }
          if (workflowId) {
            const execution = await client.query<{ id: string }>(
              `INSERT INTO workflow_executions
                (organization_id, workflow_id, customer_id, source_event_id, idempotency_key, status, input_snapshot)
               VALUES ($1, $2, $3, $4, $5, 'waiting_approval', $6::jsonb)
               ON CONFLICT (organization_id, idempotency_key) DO NOTHING
               RETURNING id`,
              [organizationId, workflowId, opportunityCustomerId, inserted.rows[0].id,
               `abandoned_checkout:${inserted.rows[0].id}`,
               JSON.stringify({ opportunity_id: opportunity.rows[0].id, estimated_value: amount, currency, draft_version: draftVersion, draft_hash: draftHash })]
            );
            if (execution.rows[0]) {
              const approval = await client.query<{ id: string }>(
                `INSERT INTO approval_requests
                  (organization_id, workflow_execution_id, action_type, action_payload)
                 VALUES ($1, $2, 'review_recovery_draft', $3::jsonb)
                 RETURNING id`,
                [organizationId, execution.rows[0].id,
                 JSON.stringify({ opportunity_id: opportunity.rows[0].id, message: draft, draft_version: draftVersion, draft_hash: draftHash, channel: "not_configured", send_enabled: false })]
              );
              if (approval.rows[0]) {
                await client.query(
                  `INSERT INTO workflow_execution_steps
                    (organization_id, workflow_execution_id, step_key, step_type, idempotency_key,
                     status, attempt_count, input_snapshot, result_snapshot, started_at, finished_at)
                   VALUES
                    ($1, $2, 'prepare_recovery_draft', 'prepare_recovery_draft', $3,
                     'succeeded', 1, $4::jsonb, $5::jsonb, now(), now()),
                    ($1, $2, 'request_human_approval', 'request_human_approval', $6,
                     'waiting_approval', 0, $7::jsonb, NULL, now(), NULL)
                   ON CONFLICT (organization_id, workflow_execution_id, step_key) DO NOTHING`,
                  [
                    organizationId,
                    execution.rows[0].id,
                    `recovery:${execution.rows[0].id}:prepare_recovery_draft`,
                    JSON.stringify({ opportunity_id: opportunity.rows[0].id }),
                    JSON.stringify({
                      draft_version: draftVersion,
                      draft_hash: draftHash,
                      prepared_by: "signed_commerce_webhook",
                      outbound_enabled: false
                    }),
                    `recovery:${execution.rows[0].id}:request_human_approval`,
                    JSON.stringify({
                      approval_id: approval.rows[0].id,
                      opportunity_id: opportunity.rows[0].id,
                      draft_version: draftVersion,
                      draft_hash: draftHash
                    })
                  ]
                );
              }
            }
          }
        }
      }

      await client.query(
        "UPDATE store_connections SET status = 'active', last_event_at = now(), updated_at = now() WHERE id = $1 AND organization_id = $2",
        [connectionId, organizationId]
      );

      return { duplicate: isDuplicate, eventType, normalizedOrder, recoveredOpportunity };
    });

    if ("invalidSignature" in result && result.invalidSignature) {
      return NextResponse.json({ error: "Invalid webhook signature" }, { status: 401 });
    }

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
