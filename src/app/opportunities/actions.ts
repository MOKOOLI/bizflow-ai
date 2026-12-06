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
