import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { withWebhook } from "@/lib/db";
import { hashRecoveryDraft } from "@/lib/recovery-draft";
import { isSupportedWorkflowTrigger, isWorkflowDefinitionV1 } from "@/lib/workflow-definition";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ organizationId: string; connectionId: string }> };

function safeText(value: unknown, max = 250): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const result = String(value).trim();
  return result ? result.slice(0, max) : null;
}

function safeMoney(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const raw = String(value).trim();
  return /^\d{1,12}(?:\.\d{1,4})?$/.test(raw) ? raw : null;
}

function corsJson(origin: string | null, body: Record<string, unknown>, status = 200) {
  const headers = new Headers();
  if (origin) {
    headers.set("Access-Control-Allow-Origin", origin);
    headers.set("Vary", "Origin");
  }
  return NextResponse.json(body, { status, headers });
}

export async function OPTIONS(request: Request, context: Context) {
  const { organizationId, connectionId } = await context.params;
  const origin = request.headers.get("origin");
  if (!origin) return new Response(null, { status: 403 });
  try {
    const allowed = await withWebhook(organizationId, async client => {
      const result = await client.query<{ allowed_origins: string[]; status: string }>(
        "SELECT allowed_origins, status FROM store_connections WHERE id = $1 AND organization_id = $2 AND provider = 'custom_webhook' LIMIT 1",
        [connectionId, organizationId]
      );
      return result.rows[0]?.status !== "revoked" && result.rows[0]?.status !== "paused" && Boolean(result.rows[0]?.allowed_origins.includes(origin));
    });
    if (!allowed) return new Response(null, { status: 403 });
    return new Response(null, { status: 204, headers: {
      "Access-Control-Allow-Origin": origin,
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, X-BizFlow-Tracking-Key",
      "Access-Control-Max-Age": "600",
      "Vary": "Origin"
    }});
  } catch {
    return new Response(null, { status: 404 });
  }
}

export async function POST(request: Request, context: Context) {
  const { organizationId, connectionId } = await context.params;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  if (!uuid.test(organizationId) || !uuid.test(connectionId)) {
    return corsJson(request.headers.get("origin"), { error: "Unknown tracking endpoint" }, 404);
  }
  const origin = request.headers.get("origin");
  const token = request.headers.get("x-bizflow-tracking-key") || "";
  if (!origin || !token || token.length > 200) {
    return corsJson(origin, { error: "Tracking key and browser origin are required" }, 401);
  }

  const raw = await request.text();
  if (!raw || Buffer.byteLength(raw, "utf8") > 16 * 1024) {
    return corsJson(origin, { error: "Invalid or oversized event" }, 413);
  }
  let body: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    body = parsed as Record<string, unknown>;
  } catch {
    return corsJson(origin, { error: "Event must be a JSON object" }, 400);
  }

  const eventType = safeText(body.event_type, 80)?.toLowerCase();
  if (eventType !== "checkout.abandoned" && eventType !== "cart.abandoned") {
    return corsJson(origin, { error: "Only explicit abandoned-checkout events are accepted by this endpoint" }, 400);
  }

  try {
    const tokenHash = createHash("sha256").update(token).digest("hex");
    const result = await withWebhook(organizationId, async client => {
      const connection = await client.query<{ tracking_token_hash: string; allowed_origins: string[]; status: string }>(
        `SELECT tracking_token_hash, allowed_origins, status FROM store_connections
         WHERE id = $1 AND organization_id = $2 AND provider = 'custom_webhook' LIMIT 1`,
        [connectionId, organizationId]
      );
      const row = connection.rows[0];
      if (!row || row.status === "revoked" || row.status === "paused" || !row.tracking_token_hash) {
        throw new Error("TRACKING_NOT_FOUND");
      }
      const expected = Buffer.from(row.tracking_token_hash, "hex");
      const supplied = Buffer.from(tokenHash, "hex");
      if (expected.length !== supplied.length || !timingSafeEqual(expected, supplied)) throw new Error("TRACKING_NOT_FOUND");
      if (!row.allowed_origins.includes(origin)) throw new Error("ORIGIN_NOT_ALLOWED");

      const window = new Date();
      window.setSeconds(0, 0);
      const rate = await client.query<{ request_count: number }>(
        `INSERT INTO storefront_tracking_rate_limits
          (store_connection_id, organization_id, window_started_at, request_count)
         VALUES ($1, $2, $3, 1)
         ON CONFLICT (store_connection_id, window_started_at)
         DO UPDATE SET request_count = storefront_tracking_rate_limits.request_count + 1
         RETURNING request_count`,
        [connectionId, organizationId, window]
      );
      if (Number(rate.rows[0]?.request_count ?? 0) > 120) throw new Error("RATE_LIMITED");
      if (Number(rate.rows[0]?.request_count ?? 0) === 60) {
        await client.query("DELETE FROM storefront_tracking_rate_limits WHERE store_connection_id = $1 AND window_started_at < now() - interval '48 hours'", [connectionId]);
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

      const eventId = randomUUID();
      const customerEmail = safeText(body.email, 250)?.toLowerCase() ?? null;
      const externalCustomerId = safeText(body.customer_id, 250);
      const checkoutId = safeText(body.checkout_id || body.cart_id, 250);
      const currencyRaw = safeText(body.currency, 3);
      const currency = currencyRaw && /^[A-Za-z]{3}$/.test(currencyRaw) ? currencyRaw.toUpperCase() : null;
      const amount = safeMoney(body.total);
      let customerId: string | null = null;
      if (externalCustomerId) {
        const found = await client.query<{ id: string }>(
          `SELECT id FROM customers WHERE organization_id = $1 AND store_connection_id = $2
           AND external_customer_id = $3 LIMIT 1`,
          [organizationId, connectionId, externalCustomerId]
        );
        customerId = found.rows[0]?.id ?? null;
      }
      if (!customerId && customerEmail) {
        const found = await client.query<{ id: string }>(
          `SELECT id FROM customers WHERE organization_id = $1 AND store_connection_id = $2
           AND email_normalized = $3 ORDER BY created_at ASC LIMIT 1`,
          [organizationId, connectionId, customerEmail]
        );
        customerId = found.rows[0]?.id ?? null;
      }
      let customerName: string | null = null;
      let consent = "unknown";
      let hasEmailAddress = false;
      let emailSuppressed = false;
      if (customerId) {
        const customer = await client.query<{
          full_name: string | null;
          marketing_consent: string;
          email_normalized: string | null;
        }>(
          "SELECT full_name, marketing_consent, email_normalized FROM customers WHERE id = $1 AND organization_id = $2 LIMIT 1",
          [customerId, organizationId]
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
          [organizationId, customerId]
        );
        emailSuppressed = suppression.rows[0]?.suppressed === true;
      }

      const safePayload = {
        checkout_id: checkoutId,
        total: amount,
        currency,
        page_url: safeText(body.page_url, 500),
        source: "bizflow_storefront_sdk"
      };
      const event = await client.query<{ id: string }>(
        `INSERT INTO commerce_events
          (organization_id, store_connection_id, provider_event_id, event_type, occurred_at, payload, customer_id)
         VALUES ($1, $2, $3, $4, now(), $5::jsonb, $6)
         ON CONFLICT (store_connection_id, provider_event_id) DO NOTHING
         RETURNING id`,
        [organizationId, connectionId, eventId, eventType, JSON.stringify(safePayload), customerId]
      );
      if (!event.rows[0]) return { duplicate: true, opportunityCreated: false };

      const emailEligible = consent === "granted" && hasEmailAddress && !emailSuppressed;
      const draft = emailEligible
        ? `Hi${customerName ? ` ${customerName.split(" ")[0]}` : ""}, you still have items waiting in your checkout. If you'd like to complete your purchase, you can return to your cart whenever it suits you.`
        : null;
      const draftVersion = 1;
      const draftHash = draft ? hashRecoveryDraft(draft) : null;
      const opportunity = await client.query<{ id: string }>(
        `INSERT INTO revenue_opportunities
          (organization_id, store_connection_id, customer_id, source_event_id, external_checkout_id,
           status, currency, estimated_value, draft_message, draft_version)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (source_event_id) DO NOTHING RETURNING id`,
        [organizationId, connectionId, customerId, event.rows[0].id, checkoutId,
          emailEligible ? "approval_pending" : "consent_required", currency, amount, draft, draftVersion]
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
             'Prepare a consent-aware recovery draft for human approval.', $2,
             'active', $3::jsonb)
           ON CONFLICT (organization_id, workflow_key) DO UPDATE SET
             trigger_type = EXCLUDED.trigger_type,
             definition = EXCLUDED.definition,
             updated_at = now()
           RETURNING id`,
          [organizationId, workflowTrigger, JSON.stringify(workflowDefinition)]
        );
        const workflowId = workflow.rows[0]?.id;
        if (workflowId) {
          const execution = await client.query<{ id: string }>(
            `INSERT INTO workflow_executions
              (organization_id, workflow_id, customer_id, source_event_id, idempotency_key, status, input_snapshot)
             VALUES ($1, $2, $3, $4, $5, 'waiting_approval', $6::jsonb)
             ON CONFLICT (organization_id, idempotency_key) DO NOTHING RETURNING id`,
            [organizationId, workflowId, customerId, event.rows[0].id, `abandoned_checkout:${event.rows[0].id}`,
              JSON.stringify({ opportunity_id: opportunity.rows[0].id, estimated_value: amount, currency, draft_version: draftVersion, draft_hash: draftHash })]
          );
          if (execution.rows[0]) {
            const approval = await client.query<{ id: string }>(
              `INSERT INTO approval_requests (organization_id, workflow_execution_id, action_type, action_payload)
               VALUES ($1, $2, 'review_recovery_draft', $3::jsonb)
               RETURNING id`,
              [organizationId, execution.rows[0].id,
                JSON.stringify({
                  opportunity_id: opportunity.rows[0].id,
                  message: draft,
                  draft_version: draftVersion,
                  draft_hash: draftHash,
                  channel: "not_configured",
                  send_enabled: false
                })]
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
                    prepared_by: "storefront_sdk",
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
      await client.query(
        "UPDATE store_connections SET last_event_at = now(), updated_at = now() WHERE id = $1 AND organization_id = $2",
        [connectionId, organizationId]
      );
      return { duplicate: false, opportunityCreated: Boolean(opportunity.rows[0]), consentRequired: consent !== "granted" };
    });
    return corsJson(origin, { accepted: true, ...result });
  } catch (error) {
    const code = error instanceof Error ? error.message : "";
    if (code === "TRACKING_NOT_FOUND") return corsJson(origin, { error: "Invalid tracking credentials" }, 401);
    if (code === "ORIGIN_NOT_ALLOWED") return corsJson(origin, { error: "This website origin is not allowed" }, 403);
    if (code === "RATE_LIMITED") return corsJson(origin, { error: "Tracking rate limit exceeded" }, 429);
    return corsJson(origin, { error: "Tracking event could not be processed" }, 500);
  }
}
