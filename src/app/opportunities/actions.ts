"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth/server";
import { query, withTenant } from "@/lib/db";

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
    const candidate = await client.query<{ action_payload: { opportunity_id?: string } }>(
      `SELECT action_payload FROM approval_requests
       WHERE id = $1 AND organization_id = $2 AND status = 'pending'
         AND action_type = 'review_recovery_draft'
       LIMIT 1`,
      [approvalId, account.primary_organization_id]
    );
    const candidateOpportunityId = candidate.rows[0]?.action_payload?.opportunity_id;
    if (!candidateOpportunityId) throw new Error("This recovery approval is no longer available.");

    const candidateOpportunity = await client.query<{ customer_id: string | null }>(
      "SELECT customer_id FROM revenue_opportunities WHERE id = $1 AND organization_id = $2 LIMIT 1",
      [candidateOpportunityId, account.primary_organization_id]
    );
    const candidateCustomerId = candidateOpportunity.rows[0]?.customer_id;
    if (!candidateCustomerId) throw new Error("A customer identity is required before approving an email recovery draft.");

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

    // Re-read after acquiring the customer lock. A concurrent suppression may
    // have changed the opportunity while this transaction was waiting.
    const eligibleOpportunity = await client.query<{ status: string }>(
      "SELECT status FROM revenue_opportunities WHERE id = $1 AND organization_id = $2 LIMIT 1",
      [candidateOpportunityId, account.primary_organization_id]
    );
    if (eligibleOpportunity.rows[0]?.status !== "approval_pending") {
      throw new Error("This recovery opportunity is no longer eligible for approval.");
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

    const opportunityId = row.action_payload?.opportunity_id;
    if (opportunityId) {
      await client.query(
        "UPDATE revenue_opportunities SET status = $1, updated_at = now() WHERE id = $2 AND organization_id = $3 AND status = 'approval_pending'",
        [decision === "approved" ? "approved_not_sent" : "dismissed", opportunityId, account.primary_organization_id]
      );
    }
    if (decision === "rejected") {
      await client.query(
        "UPDATE workflow_executions SET status = 'cancelled', finished_at = now() WHERE id = $1 AND organization_id = $2 AND status = 'waiting_approval'",
        [row.workflow_execution_id, account.primary_organization_id]
      );
    }
    await client.query(
      `INSERT INTO audit_logs (organization_id, actor_user_id, action, target_type, target_id, outcome, metadata)
       VALUES ($1, $2, $3, 'approval_request', $4, 'success', $5::jsonb)`,
      [account.primary_organization_id, account.id, decision === "approved" ? "recovery_draft.approved" : "recovery_draft.rejected", approvalId, JSON.stringify({ opportunity_id: opportunityId ?? null, outbound_sent: false })]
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
         SET status = 'consent_required', draft_message = NULL, updated_at = now()
         WHERE organization_id = $1 AND customer_id = $2
           AND status IN ('open', 'consent_required', 'approval_pending', 'approved_not_sent')
         RETURNING id
       ), cancelled_approvals AS (
         UPDATE approval_requests
         SET status = 'cancelled', decided_at = now(),
             decision_note = 'Email contact suppressed by workspace operator.'
         WHERE organization_id = $1 AND status = 'pending'
           AND action_payload->>'opportunity_id' IN (
             SELECT id::text FROM blocked_opportunities
           )
         RETURNING workflow_execution_id
       )
       UPDATE workflow_executions we
       SET status = 'cancelled', finished_at = now(),
           error_code = 'CONTACT_SUPPRESSED',
           error_message = 'Email contact suppressed by workspace operator.'
       FROM cancelled_approvals ca
       WHERE we.id = ca.workflow_execution_id
         AND we.organization_id = $1 AND we.status = 'waiting_approval'`,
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
