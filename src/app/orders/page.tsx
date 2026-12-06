import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowUpRight, CreditCard, Package, ShoppingBag } from "lucide-react";
import { auth } from "@/lib/auth/server";
import { query, withTenant } from "@/lib/db";

export const dynamic = "force-dynamic";

type OrderRow = {
  id: string;
  external_order_id: string;
  order_status: string;
  currency: string | null;
  total_amount: string | null;
  placed_at: string | null;
  customer_name: string | null;
  customer_email: string | null;
  source_name: string;
};

export default async function OrdersPage() {
  const { data: session } = await auth.getSession();
  if (!session?.user?.id) redirect("/auth/sign-in");
  const [account] = await query<{ id: string; primary_organization_id: string | null }>`
    SELECT id, primary_organization_id FROM app_users WHERE auth_subject = ${session.user.id} LIMIT 1
  `;
  if (!account?.primary_organization_id) redirect("/onboarding");

  const data = await withTenant(account.id, account.primary_organization_id, async (client) => {
    const [summary, revenue, rows] = await Promise.all([
      client.query<{ total: string; linked: string }>(
        `SELECT count(*)::text AS total,
          count(*) FILTER (WHERE customer_id IS NOT NULL)::text AS linked
         FROM commerce_orders`
      ),
      client.query<{ currency: string | null; total: string; amount: string }>(
        `SELECT currency, count(*)::text AS total,
          COALESCE(sum(total_amount) FILTER (WHERE order_status NOT IN ('cancelled','refunded','failed','trash')), 0)::text AS amount
         FROM commerce_orders GROUP BY currency ORDER BY currency NULLS LAST`
      ),
      client.query<OrderRow>(
        `SELECT o.id, o.external_order_id, o.order_status, o.currency, o.total_amount, o.placed_at,
          c.full_name AS customer_name, c.email_normalized AS customer_email, s.display_name AS source_name
         FROM commerce_orders o
         JOIN store_connections s ON s.id = o.store_connection_id
         LEFT JOIN customers c ON c.id = o.customer_id
         ORDER BY o.placed_at DESC NULLS LAST, o.created_at DESC
         LIMIT 50`
      )
    ]);
    return { summary: summary.rows[0], revenue: revenue.rows, orders: rows.rows };
  });

  const total = Number(data.summary?.total ?? 0);
  const linked = Number(data.summary?.linked ?? 0);

  return (
    <main className="min-h-screen px-5 py-7 sm:px-8 lg:px-10">
      <div className="mx-auto max-w-6xl">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div><div className="eyebrow mb-2">COMMERCE INTELLIGENCE</div><h1 className="text-3xl font-semibold tracking-tight text-white">Orders & revenue</h1><p className="mt-2 text-sm text-slate-500">Normalized order facts received from verified commerce webhooks.</p></div>
          <Link href="/integrations" className="inline-flex items-center gap-2 rounded-xl border border-white/10 px-4 py-2.5 text-xs font-semibold text-slate-300 hover:bg-white/[0.04]">Manage sources <ArrowUpRight size={14}/></Link>
        </div>

        <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <div className="surface rounded-2xl p-5"><div className="mb-3 flex items-center justify-between text-xs text-slate-400">Orders recorded <ShoppingBag size={15} className="text-emerald-300"/></div><div className="text-3xl font-semibold text-white">{total.toLocaleString()}</div><div className="mt-2 text-[10px] text-slate-600">Unique orders across connected stores</div></div>
          <div className="surface rounded-2xl p-5"><div className="mb-3 flex items-center justify-between text-xs text-slate-400">Customers identified <Package size={15} className="text-sky-300"/></div><div className="text-3xl font-semibold text-white">{linked.toLocaleString()}</div><div className="mt-2 text-[10px] text-slate-600">Orders linked to a customer record</div></div>
          <div className="surface rounded-2xl p-5 sm:col-span-2 xl:col-span-1"><div className="mb-3 flex items-center justify-between text-xs text-slate-400">Recorded order value <CreditCard size={15} className="text-emerald-300"/></div>{data.revenue.length === 0 ? <div className="text-3xl font-semibold text-white">—</div> : <div className="space-y-1">{data.revenue.map(item=><div key={item.currency ?? "unknown"} className="flex items-baseline justify-between gap-3"><span className="text-2xl font-semibold text-white">{Number(item.amount).toLocaleString(undefined,{maximumFractionDigits:2})}</span><span className="text-xs text-slate-400">{item.currency ?? "Currency unknown"}</span></div>)}</div>}<div className="mt-2 text-[10px] text-slate-600">Excludes cancelled, refunded and failed orders · grouped by currency</div></div>
        </div>

        <section className="surface overflow-hidden rounded-2xl">
          <div className="border-b border-white/[0.07] px-5 py-4"><h2 className="text-sm font-semibold text-slate-100">Recent orders</h2><p className="mt-1 text-[10px] text-slate-500">Latest 50 normalized records · newest first</p></div>
          {data.orders.length === 0 ? <div className="flex flex-col items-center px-6 py-16 text-center"><div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-white/[0.08] bg-white/[0.03] text-slate-400"><ShoppingBag size={23}/></div><h3 className="text-sm font-semibold text-slate-200">No orders received yet</h3><p className="mt-2 max-w-md text-xs leading-6 text-slate-500">Connect a WooCommerce webhook and send a signed order event. BizFlow will normalize the order, link its customer when possible, and preserve the source event for audit.</p><Link href="/integrations" className="mt-5 inline-flex items-center gap-2 rounded-lg bg-emerald-300 px-4 py-2.5 text-xs font-semibold text-[#071411]">Connect a commerce source <ArrowUpRight size={13}/></Link></div> : <div className="overflow-x-auto"><table className="w-full min-w-[820px] text-left text-xs"><thead className="bg-white/[0.025] text-[10px] uppercase tracking-wider text-slate-500"><tr><th className="px-5 py-3 font-medium">Order</th><th className="px-5 py-3 font-medium">Customer</th><th className="px-5 py-3 font-medium">Source</th><th className="px-5 py-3 font-medium">Status</th><th className="px-5 py-3 font-medium">Value</th><th className="px-5 py-3 font-medium">Placed</th></tr></thead><tbody className="divide-y divide-white/[0.06]">{data.orders.map(order=><tr key={order.id} className="hover:bg-white/[0.02]"><td className="px-5 py-4 font-medium text-slate-200">#{order.external_order_id}</td><td className="px-5 py-4"><div className="text-slate-300">{order.customer_name || "Guest / unknown"}</div><div className="mt-1 text-[10px] text-slate-500">{order.customer_email || "No email recorded"}</div></td><td className="px-5 py-4 text-slate-400">{order.source_name}</td><td className="px-5 py-4"><span className="rounded-full border border-white/[0.08] px-2.5 py-1 text-[10px] text-slate-400">{order.order_status}</span></td><td className="px-5 py-4 text-slate-200">{order.total_amount === null ? "—" : `${Number(order.total_amount).toLocaleString(undefined,{maximumFractionDigits:2})} ${order.currency ?? ""}`}</td><td className="px-5 py-4 text-slate-500">{order.placed_at ? new Date(order.placed_at).toLocaleString() : "—"}</td></tr>)}</tbody></table></div>}
        </section>
        <p className="mt-5 text-[10px] leading-5 text-slate-600">This is recorded gross order value, not incremental or AI-attributed revenue. Attribution will be introduced only after a measurable workflow and attribution window are in place.</p>
      </div>
    </main>
  );
}
