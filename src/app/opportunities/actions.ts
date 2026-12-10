"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth/server";
import { query, withTenant } from "@/lib/db";
import { hashRecoveryDraft } from "@/lib/recovery-draft";

async function decideApproval(formData: FormData, decision: "approved" | "rejected") {
  const approvalId = String(formData.get("approvalId") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(approvalId)) throw new Error("Invalid approval request.");

  const { data: session } = await auth.getSession();
  if (!session?.user?.id) redirect("/auth/sign-in");
  const [account] = await query<{ id: string; primary_organization_id: string | null }>`
    SELECT id, primary_organization_id FROM app_users WHERE auth_subject = ${session.user.id} LIMIT 1
  `;
  if (!account?.primary_organization_id) redirect("/onboarding");

  await withTenant(account.id, account.primary_organization_id, async (client) => {
    const membership = await client.query<{ role: string }>(
      "SELECT role FROM organization_memberships WHERE organization_id = $1 AND user_id = $2 LIMIT 1",
      [account.primary_organization_id, account.id]
    );
    if (!["owner", "admin", "operator"].includes(membership.rows[0]?.role ?? "")) {
      throw new Error("Your workspace role cannot decide recovery approvals.");
    }

    // Re-check contact eligibility at approval time, not only when the draft was created.
    // Lock the customer first so approval and operator suppression serialize on the same row.
    const candidate = await client.query<{
      action_payload: {
        opportunity_id?: string;
        message?: string;
        draft_version?: number;
        draft_hash?: string;
      };
    }>(
      `SELECT action_payload FROM approval_requests
       WHERE id = $1 AND organization_id = $2 AND status = 'pending'
         AND action_type = 'review_recovery_draft'
       LIMIT 1`,
      [approvalId, account.primary_organization_id]
    );
    const approvalPayload = candidate.rows[0]?.action_payload;
    const candidateOpportunityId = approvalPayload?.opportunity_id;
    if (!candidateOpportunityId) throw new Error("This recovery approval is no longer available.");

    const candidateOpportunity = await client.query<{ customer_id: string | null }>(
      "SELECT customer_id FROM revenue_opportunities WHERE id = $1 AND organization_id = $2 LIMIT 1",
      [candidateOpportunityId, account.primary_organization_id]
    );
    const candidateCustomerId = candidateOpportunity.rows[0]?.customer_id;

    // Rejections remain possible after consent withdrawal when the approval is still pending.
    // The explicit suppression action cancels pending approvals, so those are no longer rejectable.
    // Only an approval decision needs fresh contact eligibility.
    if (decision === "approved") {
      if (!candidateCustomerId) {
        throw new Error("A customer identity is required before approving an email recovery draft.");
      }

      // Lock the customer first so approval and operator suppression serialize.
      const contact = await client.query<{ marketing_consent: string; email_normalized: string | null }>(
        `SELECT marketing_consent, email_normalized FROM customers
         WHERE id = $1 AND organization_id = $2 FOR UPDATE`,
        [candidateCustomerId, account.primary_organization_id]
      );
      if (!contact.rows[0] || contact.rows[0].marketing_consent !== "granted" || !contact.rows[0].email_normalized) {
        throw new Error("Email recovery cannot be approved without recorded consent and a valid email address.");
      }

      const suppression = await client.query<{ suppressed: boolean }>(
        `SELECT EXISTS (
           SELECT 1 FROM customer_contact_suppressions
           WHERE organization_id = $1 AND customer_id = $2
             AND channel = 'email' AND lifted_at IS NULL
         ) AS suppressed`,
        [account.primary_organization_id, candidateCustomerId]
      );
      if (suppression.rows[0]?.suppressed) {
        throw new Error("Email recovery is blocked because this customer has opted out.");
      }
    }

    // Lock and re-read the opportunity after the customer lock. The exact
    // draft body and monotonically increasing version must still match.
    const eligibleOpportunity = await client.query<{
      status: string;
      draft_message: string | null;
      draft_version: number;
    }>(
      `SELECT status, draft_message, draft_version
       FROM revenue_opportunities
       WHERE id = $1 AND organization_id = $2
       LIMIT 1 FOR UPDATE`,
      [candidateOpportunityId, account.primary_organization_id]
    );
    const currentOpportunity = eligibleOpportunity.rows[0];
    if (currentOpportunity?.status !== "approval_pending") {
      throw new Error("This recovery opportunity is no longer eligible for approval.");
    }

    const currentDraftHash = currentOpportunity.draft_message
      ? hashRecoveryDraft(currentOpportunity.draft_message)
      : null;
    if (decision === "approved" && (
      approvalPayload?.draft_version !== currentOpportunity.draft_version ||
      !approvalPayload?.draft_hash ||
      approvalPayload.draft_hash !== currentDraftHash ||
      approvalPayload.message !== currentOpportunity.draft_message
    )) {
      throw new Error("This recovery draft changed after the approval request. A new review is required.");
    }

    const approval = await client.query<{ workflow_execution_id: string; action_payload: { opportunity_id?: string } }>(
      `UPDATE approval_requests
       SET status = $1, decided_at = now(), decided_by = $2,
           decision_note = $3
       WHERE id = $4 AND organization_id = $5 AND status = 'pending'
       RETURNING workflow_execution_id, action_payload`,
      [decision, account.id, decision === "approved" ? "Draft approved; outbound sending remains disabled until a messaging provider is configured." : "Draft rejected by workspace operator.", approvalId, account.primary_organization_id]
    );
    const row = approval.rows[0];
    if (!row) throw new Error("This approval is no longer pending.");

    const approvalStepStatus = decision === "approved" ? "succeeded" : "cancelled";
    const approvalStep = await client.query<{ id: string }>(
      `UPDATE workflow_execution_steps
       SET status = $1,
           finished_at = now(),
           result_snapshot = COALESCE(result_snapshot, '{}'::jsonb) || $4::jsonb,
           error_code = $5,
           error_message = $6,
           updated_at = now()
       WHERE organization_id = $2
         AND workflow_execution_id = $3
         AND step_key = 'request_human_approval'
         AND status = 'waiting_approval'
       RETURNING id`,
      [
        approvalStepStatus,
        account.primary_organization_id,
        row.workflow_execution_id,
        JSON.stringify({
          approval_id: approvalId,
          decision,
          draft_version: currentOpportunity.draft_version,
          outbound_enabled: false
        }),
        decision === "approved" ? null : "HUMAN_REJECTED",
        decision === "approved" ? null : "Recovery draft rejected by workspace operator."
      ]
    );
    if (approvalStep.rowCount !== 1) {
      throw new Error("The human-approval step is missing or no longer waiting for a decision.");
    }

    const opportunityId = row.action_payload?.opportunity_id;
    if (opportunityId) {
      await client.query(
        "UPDATE revenue_opportunities SET status = $1, updated_at = now() WHERE id = $2 AND organization_id = $3 AND status = 'approval_pending'",
        [decision === "approved" ? "approved_not_sent" : "dismissed", opportunityId, account.primary_organization_id]
      );
    }
    const completedExecution = await client.query<{ id: string }>(
      `UPDATE workflow_executions
       SET status = $1,
           finished_at = now(),
           result_snapshot = COALESCE(result_snapshot, '{}'::jsonb) || $3::jsonb
       WHERE id = $2 AND organization_id = $4 AND status = 'waiting_approval'
       RETURNING id`,
      [
        decision === "approved" ? "succeeded" : "cancelled",
        row.workflow_execution_id,
        JSON.stringify({
          approval_id: approvalId,
          draft_version: currentOpportunity.draft_version,
          outbound_enabled: false
        }),
        account.primary_organization_id
      ]
    );
    if (completedExecution.rowCount !== 1) {
      throw new Error("Workflow execution is no longer waiting for human approval.");
    }
    await client.query(
      `INSERT INTO audit_logs (organization_id, actor_user_id, action, target_type, target_id, outcome, metadata)
       VALUES ($1, $2, $3, 'approval_request', $4, 'success', $5::jsonb)`,
      [account.primary_organization_id, account.id, decision === "approved" ? "recovery_draft.approved" : "recovery_draft.rejected", approvalId, JSON.stringify({ opportunity_id: opportunityId ?? null, draft_version: currentOpportunity.draft_version, outbound_sent: false })]
    );
  });

  revalidatePath("/opportunities");
  revalidatePath("/automations");
  redirect("/opportunities?decision=" + decision);
}

export async function approveRecoveryDraft(formData: FormData) {
  await decideApproval(formData, "approved");
}

export async function rejectRecoveryDraft(formData: FormData) {
  await decideApproval(formData, "rejected");
}


export async function suppressRecoveryEmail(formData: FormData) {
  const customerId = String(formData.get("customerId") ?? "");
  if (!/^[0-9a-f-]{36}$/i.test(customerId)) throw new Error("Invalid customer.");
  const { data: session } = await auth.getSession();
  if (!session?.user?.id) redirect("/auth/sign-in");
  const [account] = await query<{ id: string; primary_organization_id: string | null }>`
    SELECT id, primary_organization_id FROM app_users WHERE auth_subject = ${session.user.id} LIMIT 1
  `;
  if (!account?.primary_organization_id) redirect("/onboarding");

  await withTenant(account.id, account.primary_organization_id, async (client) => {
    const membership = await client.query<{ role: string }>(
      "SELECT role FROM organization_memberships WHERE organization_id = $1 AND user_id = $2 LIMIT 1",
      [account.primary_organization_id, account.id]
    );
    if (!["owner", "admin", "operator"].includes(membership.rows[0]?.role ?? "")) {
      throw new Error("Your workspace role cannot change contact permissions.");
    }

    const customer = await client.query<{ id: string }>(
      "SELECT id FROM customers WHERE id = $1 AND organization_id = $2 LIMIT 1 FOR UPDATE",
      [customerId, account.primary_organization_id]
    );
    if (!customer.rows[0]) throw new Error("Customer not found in this workspace.");

    await client.query(
      `INSERT INTO customer_contact_suppressions
        (organization_id, customer_id, channel, reason, source, created_by)
       VALUES ($1, $2, 'email', 'operator', 'opportunity_queue', $3)
       ON CONFLICT (organization_id, customer_id, channel)
         WHERE lifted_at IS NULL DO NOTHING`,
      [account.primary_organization_id, customerId, account.id]
    );

    await client.query(
      `WITH blocked_opportunities AS (
         UPDATE revenue_opportunities
         SET status = 'consent_required', draft_message = NULL, draft_version = draft_version + 1, updated_at = now()
         WHERE organization_id = $1 AND customer_id = $2
           AND status IN ('open', 'consent_required', 'approval_pending', 'approved_not_sent')
         RETURNING id
       ), cancelled_approvals AS (
         UPDATE approval_requests
         SET status = 'cancelled', decided_at = now(),
             decision_note = 'Email contact suppressed by workspace operator.'
         WHERE organization_id = $1 AND status IN ('pending', 'approved')
           AND action_payload->>'opportunity_id' IN (
             SELECT id::text FROM blocked_opportunities
           )
         RETURNING workflow_execution_id
       ), cancelled_steps AS (
         UPDATE workflow_execution_steps step
         SET status = 'cancelled',
             finished_at = now(),
             error_code = 'CONTACT_SUPPRESSED',
             error_message = 'Email contact suppressed by workspace operator.',
             result_snapshot = COALESCE(step.result_snapshot, '{}'::jsonb) ||
               jsonb_build_object('invalidated_by', 'contact_suppression'),
             updated_at = now()
         FROM cancelled_approvals ca
         WHERE step.organization_id = $1
           AND step.workflow_execution_id = ca.workflow_execution_id
           AND step.step_key = 'request_human_approval'
           AND step.status IN ('waiting_approval', 'succeeded')
         RETURNING step.id
       )
       UPDATE workflow_executions we
       SET status = 'cancelled', finished_at = now(),
           error_code = 'CONTACT_SUPPRESSED',
           error_message = 'Email contact suppressed by workspace operator.'
       FROM cancelled_approvals ca
       WHERE we.id = ca.workflow_execution_id
         AND we.organization_id = $1 AND we.status IN ('waiting_approval', 'succeeded')`,
      [account.primary_organization_id, customerId]
    );

    await client.query(
      `INSERT INTO audit_logs
        (organization_id, actor_user_id, action, target_type, target_id, outcome, metadata)
       VALUES ($1, $2, 'customer.email_suppressed', 'customer', $3, 'success', $4::jsonb)`,
      [account.primary_organization_id, account.id, customerId, JSON.stringify({ channel: "email", source: "opportunity_queue" })]
    );
  });

  revalidatePath("/opportunities");
  revalidatePath("/customers");
  redirect("/opportunities?decision=suppressed");
}
