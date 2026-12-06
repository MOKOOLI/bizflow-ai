import { Activity, Crown, RefreshCw, UserRound, Users } from "lucide-react";
import { auth } from "@/lib/auth/server";
import { query, withTenant } from "@/lib/db";

export const dynamic = "force-dynamic";

type SegmentSummary = { total: string; repeat: string; at_risk: string; new_customers: string; no_orders: string };
type TopCustomer = {
  customer_id: string; full_name: string | null; email_normalized: string | null;
  currency: string | null; order_count: string; lifetime_value: string | null; last_order_at: string | null;
};

function segment(orderCount: number, lastOrder: string | null) {
  if (orderCount === 0) return { label: "No purchases", style: "text-slate-400 border-white/10" };
  const ageDays = lastOrder ? (Date.now() - new Date(lastOrder).getTime()) / 86400000 : Infinity;
  if (orderCount >= 2 && ageDays > 90) return { label: "At risk", style: "text-amber-200 border-amber-300/20" };
  if (orderCount >= 3 && ageDays <= 60) return { label: "Loyal", style: "text-emerald-200 border-emerald-300/20" };
  if (orderCount === 1 && ageDays <= 30) return { label: "New", style: "text-sky-200 border-sky-300/20" };
  if (orderCount >= 2) return { label: "Repeat", style: "text-cyan-200 border-cyan-300/20" };
  return { label: "One-time", style: "text-slate-300 border-white/10" };
}

export default async function CustomerValueIntelligence() {
  const { data: session } = await auth.getSession();
  if (!session?.user?.id) return null;
  const [account] = await query<{ id: string; primary_organization_id: string | null }>`
    SELECT id, primary_organization_id FROM app_users WHERE auth_subject = ${session.user.id} LIMIT 1
  `;
  if (!account?.primary_organization_id) return null;

  const data = await withTenant(account.id, account.primary_organization_id, async (client) => {
    const [summary, top] = await Promise.all([
      client.query<SegmentSummary>(`
        WITH customer_orders AS (
          SELECT c.id, count(o.id)::int AS order_count, max(o.placed_at) AS last_order_at
          FROM customers c
          LEFT JOIN commerce_orders o ON o.customer_id = c.id AND o.organization_id = c.organization_id
            AND o.order_status NOT IN ('cancelled','refunded','failed','trash')
          GROUP BY c.id
        )
        SELECT count(*)::text AS total,
          count(*) FILTER (WHERE order_count >= 2)::text AS repeat,
          count(*) FILTER (WHERE order_count >= 2 AND last_order_at < now() - interval '90 days')::text AS at_risk,
          count(*) FILTER (WHERE order_count = 1 AND last_order_at >= now() - interval '30 days')::text AS new_customers,
          count(*) FILTER (WHERE order_count = 0)::text AS no_orders
        FROM customer_orders
      `),
      client.query<TopCustomer>(`
        SELECT c.id AS customer_id, c.full_name, c.email_normalized, o.currency,
          count(o.id)::text AS order_count, sum(o.total_amount)::text AS lifetime_value,
          max(o.placed_at) AS last_order_at
        FROM commerce_orders o
        JOIN customers c ON c.id = o.customer_id AND c.organization_id = o.organization_id
        WHERE o.order_status NOT IN ('cancelled','refunded','failed','trash')
        GROUP BY c.id, c.full_name, c.email_normalized, o.currency
        ORDER BY sum(o.total_amount) DESC NULLS LAST
        LIMIT 20
      `)
    ]);
    return { summary: summary.rows[0], top: top.rows };
  });

  const s = data.summary;
  return (
    <section className="surface mb-5 rounded-2xl p-5 sm:p-6">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-300/15 bg-cyan-300/[0.07] text-cyan-200"><Activity size={18}/></div>
          <div><h2 className="text-sm font-semibold text-white">Customer value intelligence</h2>
            <p className="mt-1 max-w-xl text-[10px] leading-5 text-slate-500">A transparent RFM-style view calculated from recorded, non-cancelled commerce orders.</p></div>
        </div>
        <span className="rounded-full border border-white/10 px-2.5 py-1 text-[9px] text-slate-500">Live workspace data</span>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
        {[
          { label: "Customers", value: s?.total ?? "0", icon: Users },
          { label: "Repeat buyers", value: s?.repeat ?? "0", icon: RefreshCw },
          { label: "At risk · 90d+", value: s?.at_risk ?? "0", icon: Activity },
          { label: "New · 30d", value: s?.new_customers ?? "0", icon: UserRound },
          { label: "No orders", value: s?.no_orders ?? "0", icon: Crown }
        ].map((item) => <div key={item.label} className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-4">
          <div className="flex items-center justify-between text-[9px] text-slate-500">{item.label}<item.icon size={13}/></div>
          <div className="mt-2 text-2xl font-semibold text-white">{Number(item.value).toLocaleString()}</div>
        </div>)}
      </div>
      <div className="mt-5">
        <div className="mb-3"><h3 className="text-xs font-semibold text-slate-200">Highest recorded customer value</h3>
          <p className="mt-1 text-[9px] text-slate-600">Ranked separately by currency. Lifetime value is the sum of recorded order totals, not profit.</p></div>
        {data.top.length === 0 ? <p className="rounded-xl border border-dashed border-white/10 p-5 text-[10px] text-slate-500">Customer purchase insights will appear after verified order events are received and linked to customer records.</p> : <div className="overflow-x-auto rounded-xl border border-white/[0.07]">
          <table className="w-full min-w-[640px] text-left text-[10px]">
            <thead className="bg-white/[0.025] text-[9px] uppercase tracking-wider text-slate-500"><tr><th className="px-4 py-3 font-medium">Customer</th><th className="px-4 py-3 font-medium">Segment</th><th className="px-4 py-3 font-medium">Orders</th><th className="px-4 py-3 font-medium">Recorded value</th><th className="px-4 py-3 font-medium">Last order</th></tr></thead>
            <tbody className="divide-y divide-white/[0.06]">{data.top.map((customer) => {
              const value = Number(customer.order_count);
              const item = segment(value, customer.last_order_at);
              return <tr key={customer.customer_id + (customer.currency ?? "unknown")} className="hover:bg-white/[0.02]">
                <td className="px-4 py-3"><div className="font-medium text-slate-200">{customer.full_name || "Unnamed customer"}</div><div className="mt-1 text-[9px] text-slate-600">{customer.email_normalized || "No email"}</div></td>
                <td className="px-4 py-3"><span className={`rounded-full border px-2 py-1 ${item.style}`}>{item.label}</span></td>
                <td className="px-4 py-3 text-slate-300">{value}</td>
                <td className="px-4 py-3 font-semibold text-emerald-200">{customer.lifetime_value === null ? "—" : Number(customer.lifetime_value).toLocaleString(undefined,{maximumFractionDigits:2})} <span className="text-slate-500">{customer.currency ?? ""}</span></td>
                <td className="px-4 py-3 text-slate-500">{customer.last_order_at ? new Date(customer.last_order_at).toLocaleDateString() : "—"}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>}
      </div>
      <p className="mt-4 text-[9px] leading-4 text-slate-600">Segments are transparent operational heuristics: “at risk” means 2+ valid orders and no valid order in the last 90 days; “new” means one valid order in the last 30 days; “loyal” means 3+ valid orders with activity in the last 60 days. No automated customer contact or profiling-based decision is triggered.</p>
    </section>
  );
}
