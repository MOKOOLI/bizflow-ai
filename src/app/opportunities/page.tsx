import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowUpRight, CheckCircle2, Clock3, ShieldCheck, ShoppingBag, UserRound } from "lucide-react";
import { auth } from "@/lib/auth/server";
import { query, withTenant } from "@/lib/db";
import { approveRecoveryDraft, rejectRecoveryDraft, suppressRecoveryEmail } from "./actions";

export const dynamic = "force-dynamic";

type OpportunityRow = {
  id: string;
  status: string;
  currency: string | null;
  estimated_value: string | null;
  opened_at: string;
  expires_at: string;
  customer_name: string | null;
  customer_email: string | null;
  customer_id: string | null;
  email_suppressed: boolean;
  source_name: string;
  draft_message: string | null;
  approval_id: string | null;
  approval_status: string | null;
};

export default async function OpportunitiesPage({ searchParams }: { searchParams: Promise<{ decision?: string }> }) {
  const params = await searchParams;
  const { data: session } = await auth.getSession();
  if (!session?.user?.id) redirect("/auth/sign-in");
  const [account] = await query<{ id: string; primary_organization_id: string | null }>`
    SELECT id, primary_organization_id FROM app_users WHERE auth_subject = ${session.user.id} LIMIT 1
  `;
  if (!account?.primary_organization_id) redirect("/onboarding");

  const data = await withTenant(account.id, account.primary_organization_id, async (client) => {
    const [summary, values, recoveredValues, rows] = await Promise.all([
      client.query<{ open: string; consent: string; pending: string; approved: string; recovered: string }>(
        `SELECT
          count(*) FILTER (WHERE o.status = 'open')::text AS open,
          count(*) FILTER (WHERE o.status = 'consent_required')::text AS consent,
          count(*) FILTER (WHERE o.status = 'approval_pending')::text AS pending,
          count(*) FILTER (WHERE o.status = 'approved_not_sent')::text AS approved,
          count(DISTINCT o.recovered_order_id) FILTER (
            WHERE o.status = 'recovered'
              AND EXISTS (
                SELECT 1 FROM commerce_orders co
                WHERE co.id = o.recovered_order_id
                  AND lower(co.order_status) IN ('processing', 'completed')
              )
          )::text AS recovered
         FROM revenue_opportunities o`
      ),
      client.query<{ currency: string | null; amount: string }>(
        `SELECT currency, COALESCE(sum(estimated_value), 0)::text AS amount
         FROM revenue_opportunities
         WHERE status IN ('open', 'consent_required', 'approval_pending', 'approved_not_sent')
         GROUP BY currency ORDER BY currency NULLS LAST`
      ),
      client.query<{ currency: string | null; amount: string; orders: string }>(
        `WITH paid_attributed_orders AS (
           SELECT DISTINCT co.id, co.currency, co.total_amount
           FROM revenue_opportunities o
           JOIN commerce_orders co
             ON co.id = o.recovered_order_id
            AND co.organization_id = o.organization_id
           WHERE o.status = 'recovered'
             AND lower(co.order_status) IN ('processing', 'completed')
         )
         SELECT currency,
                COALESCE(sum(total_amount), 0)::text AS amount,
                count(*)::text AS orders
         FROM paid_attributed_orders
         GROUP BY currency
         ORDER BY currency NULLS LAST`
      ),
      client.query<OpportunityRow>(
        `SELECT o.id, o.status, o.currency, o.estimated_value, o.opened_at, o.expires_at,
          o.draft_message, c.full_name AS customer_name, c.email_normalized AS customer_email,
          c.id AS customer_id,
          EXISTS (
            SELECT 1 FROM customer_contact_suppressions cs
            WHERE cs.organization_id = o.organization_id
              AND cs.customer_id = o.customer_id
              AND cs.channel = 'email' AND cs.lifted_at IS NULL
          ) AS email_suppressed,
          s.display_name AS source_name, a.id AS approval_id, a.status AS approval_status
         FROM revenue_opportunities o
         JOIN store_connections s ON s.id = o.store_connection_id
         LEFT JOIN customers c ON c.id = o.customer_id
         LEFT JOIN LATERAL (
           SELECT ar.id, ar.status
           FROM approval_requests ar
           JOIN workflow_executions we ON we.id = ar.workflow_execution_id
           WHERE ar.organization_id = o.organization_id
             AND ar.action_payload->>'opportunity_id' = o.id::text
           ORDER BY ar.requested_at DESC LIMIT 1
         ) a ON true
         ORDER BY o.opened_at DESC LIMIT 100`
      )
    ]);
    return { summary: summary.rows[0], values: values.rows, recoveredValues: recoveredValues.rows, opportunities: rows.rows };
  });

  const s = data.summary;
  return (
    <main className="min-h-screen px-5 py-7 sm:px-8 lg:px-10">
      <div className="mx-auto max-w-6xl">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div><div className="eyebrow mb-2">REVENUE RECOVERY ENGINE</div><h1 className="text-3xl font-semibold tracking-tight text-white">Opportunities & approvals</h1><p className="mt-2 text-sm text-slate-500">Identify checkout recovery opportunities, review drafts, and measure outcomes without overstating revenue.</p></div>
          <Link href="/integrations" className="inline-flex items-center gap-2 rounded-xl border border-white/10 px-4 py-2.5 text-xs font-semibold text-slate-300 hover:bg-white/[0.04]">Manage event sources <ArrowUpRight size={14}/></Link>
        </div>

        {params.decision && <div className="mb-5 rounded-xl border border-emerald-300/20 bg-emerald-300/[0.06] px-4 py-3 text-xs text-emerald-200">{params.decision === "approved" ? "Draft approved. It has not been sent." : params.decision === "rejected" ? "Draft rejected and the workflow proposal was cancelled." : "Email contact suppressed. Pending recovery approvals were cancelled."}</div>}

        <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          <div className="surface rounded-2xl p-5"><div className="mb-3 flex items-center justify-between text-xs text-slate-400">Open opportunities <ShoppingBag size={15} className="text-emerald-300"/></div><div className="text-3xl font-semibold text-white">{Number(s?.open ?? 0).toLocaleString()}</div><div className="mt-2 text-[10px] text-slate-600">Awaiting eligibility and review</div></div>
          <div className="surface rounded-2xl p-5"><div className="mb-3 flex items-center justify-between text-xs text-slate-400">Consent required <ShieldCheck size={15} className="text-amber-300"/></div><div className="text-3xl font-semibold text-white">{Number(s?.consent ?? 0).toLocaleString()}</div><div className="mt-2 text-[10px] text-slate-600">No marketing permission on record</div></div>
          <div className="surface rounded-2xl p-5"><div className="mb-3 flex items-center justify-between text-xs text-slate-400">Pending approvals <Clock3 size={15} className="text-sky-300"/></div><div className="text-3xl font-semibold text-white">{Number(s?.pending ?? 0).toLocaleString()}</div><div className="mt-2 text-[10px] text-slate-600">Requires an authorized operator</div></div>
          <div className="surface rounded-2xl p-5"><div className="mb-3 flex items-center justify-between text-xs text-slate-400">Approved, not sent <CheckCircle2 size={15} className="text-emerald-300"/></div><div className="text-3xl font-semibold text-white">{Number(s?.approved ?? 0).toLocaleString()}</div><div className="mt-2 text-[10px] text-slate-600">Waiting for messaging integration</div></div>
          <div className="surface rounded-2xl p-5"><div className="mb-3 flex items-center justify-between text-xs text-slate-400">Paid recoveries <CheckCircle2 size={15} className="text-emerald-300"/></div><div className="text-3xl font-semibold text-white">{Number(s?.recovered ?? 0).toLocaleString()}</div><div className="mt-2 text-[10px] text-slate-600">Matched to currently paid orders</div></div>
        </div>

        <section className="surface mb-5 rounded-2xl p-5">
          <div className="mb-3 text-xs font-semibold text-slate-200">Potential checkout value</div>
          {data.values.length ? <div className="flex flex-wrap gap-x-8 gap-y-2">{data.values.map(v=><div key={v.currency ?? "unknown"}><div className="text-2xl font-semibold text-white">{Number(v.amount).toLocaleString(undefined,{maximumFractionDigits:2})} <span className="text-sm text-slate-400">{v.currency ?? "Unknown currency"}</span></div></div>)}</div> : <div className="text-sm text-slate-500">No estimated value has been recorded yet.</div>}
          <p className="mt-3 text-[10px] leading-5 text-slate-600">Potential value is not recovered revenue. A purchase is counted as recovered only after an order is matched within the configured 72-hour attribution window.</p>
        </section>

        <section className="surface mb-5 rounded-2xl p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div><div className="text-xs font-semibold text-slate-200">Attributed recovered revenue</div><p className="mt-1 text-[10px] text-slate-500">Order value from matched, currently paid commerce orders</p></div>
            <span className="rounded-full border border-emerald-300/20 bg-emerald-300/[0.06] px-2.5 py-1 text-[9px] text-emerald-200">Verified order status</span>
          </div>
          {data.recoveredValues.length ? <div className="flex flex-wrap gap-x-8 gap-y-3">{data.recoveredValues.map(v=><div key={v.currency ?? "unknown"}><div className="text-2xl font-semibold text-white">{Number(v.amount).toLocaleString(undefined,{maximumFractionDigits:2})} <span className="text-sm text-slate-400">{v.currency ?? "Unknown currency"}</span></div><div className="mt-1 text-[10px] text-slate-500">{Number(v.orders).toLocaleString()} matched paid orders</div></div>)}</div> : <div className="text-sm text-slate-500">No currently paid orders have been attributed to an abandoned checkout.</div>}
          <p className="mt-3 text-[10px] leading-5 text-slate-600">This is operational attribution based on a customer match within the configured window, not proof that the recovery message caused the purchase. Refunded, cancelled, pending, and on-hold orders are excluded from this live total.</p>
        </section>

        <section className="surface overflow-hidden rounded-2xl">
          <div className="border-b border-white/[0.07] px-5 py-4"><h2 className="text-sm font-semibold text-slate-100">Recovery opportunity queue</h2><p className="mt-1 text-[10px] text-slate-500">Latest 100 explicit abandoned-checkout events</p></div>
          {data.opportunities.length === 0 ? <div className="flex flex-col items-center px-6 py-16 text-center"><div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-white/[0.08] bg-white/[0.03] text-slate-400"><ShoppingBag size={23}/></div><h3 className="text-sm font-semibold text-slate-200">No recovery opportunities yet</h3><p className="mt-2 max-w-lg text-xs leading-6 text-slate-500">The engine creates an opportunity only when a signed commerce source sends an explicit event whose type includes “abandoned”. WooCommerce does not provide abandoned-cart events natively; a compatible cart-tracking extension or custom event source is required.</p><Link href="/integrations" className="mt-5 inline-flex items-center gap-2 rounded-lg bg-emerald-300 px-4 py-2.5 text-xs font-semibold text-[#071411]">Configure event source <ArrowUpRight size={13}/></Link></div> : <div className="divide-y divide-white/[0.06]">{data.opportunities.map(item=><article key={item.id} className="px-5 py-5">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2"><span className="text-sm font-semibold text-slate-100">Abandoned checkout</span><span className="rounded-full border border-white/[0.10] px-2.5 py-1 text-[10px] text-slate-400">{item.status.replaceAll("_"," ")}</span></div>
                <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-slate-500"><span className="flex items-center gap-1.5"><UserRound size={12}/>{item.customer_name || item.customer_email || "Guest / unidentified"}</span><span>{item.source_name}</span><span>{new Date(item.opened_at).toLocaleString()}</span></div>
                {item.draft_message && <div className="mt-4 rounded-xl border border-white/[0.07] bg-white/[0.025] p-4"><div className="mb-2 text-[9px] font-semibold uppercase tracking-wider text-slate-500">Message draft · not sent</div><p className="text-xs leading-6 text-slate-300">{item.draft_message}</p></div>}
                {item.email_suppressed && <p className="mt-3 text-[11px] text-amber-200">Email contact is suppressed for this customer. Recovery drafts and pending approvals are blocked.</p>}
                {!item.email_suppressed && item.status === "consent_required" && <p className="mt-3 text-[11px] text-amber-200">Marketing permission, a usable email address, or contact eligibility is missing. This opportunity is blocked from outbound follow-up.</p>}
                {item.status === "approved_not_sent" && <p className="mt-3 text-[11px] text-emerald-200">Approved by an operator. No message was sent; connect a messaging provider to enable delivery.</p>}
              </div>
              <div className="text-right"><div className="text-xl font-semibold text-white">{item.estimated_value === null ? "—" : Number(item.estimated_value).toLocaleString(undefined,{maximumFractionDigits:2})}</div><div className="text-[10px] text-slate-500">{item.currency ?? "Value unknown"}</div><div className="mt-2 text-[9px] text-slate-600">Expires {new Date(item.expires_at).toLocaleDateString()}</div></div>
            </div>
            {item.customer_id && !item.email_suppressed && <form action={suppressRecoveryEmail} className="mt-4">
              <input type="hidden" name="customerId" value={item.customer_id}/>
              <button className="rounded-lg border border-amber-300/20 px-3 py-2 text-[10px] font-medium text-amber-200 hover:bg-amber-300/[0.06]">Suppress email contact</button>
            </form>}
            {item.approval_id && item.approval_status === "pending" && item.status === "approval_pending" && <div className="mt-4 flex flex-wrap gap-2 border-t border-white/[0.06] pt-4">
              <form action={approveRecoveryDraft}><input type="hidden" name="approvalId" value={item.approval_id}/><button className="rounded-lg bg-emerald-300 px-4 py-2 text-[11px] font-semibold text-[#071411]">Approve draft (not send)</button></form>
              <form action={rejectRecoveryDraft}><input type="hidden" name="approvalId" value={item.approval_id}/><button className="rounded-lg border border-white/10 px-4 py-2 text-[11px] font-medium text-slate-300 hover:bg-white/[0.04]">Reject</button></form>
            </div>}
          </article>)}</div>}
        </section>
        <p className="mt-5 text-[10px] leading-5 text-slate-600">Approval changes the draft state only. BizFlow currently has outbound delivery disabled, and approval never overrides consent or unsubscribe status.</p>
      </div>
    </main>
  );
}
