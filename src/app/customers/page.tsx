import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowDownLeft, ArrowUpRight, Search, Users } from "lucide-react";
import { auth } from "@/lib/auth/server";
import { query, withTenant } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function CustomersPage() {
  const { data: session } = await auth.getSession();
  if (!session?.user?.id) redirect("/auth/sign-in");
  const [account] = await query<{ id: string; primary_organization_id: string | null }>`
    SELECT id, primary_organization_id FROM app_users WHERE auth_subject = ${session.user.id} LIMIT 1
  `;
  if (!account?.primary_organization_id) redirect("/onboarding");

  const data = await withTenant(account.id, account.primary_organization_id, async (client) => {
    const [count, rows] = await Promise.all([
      client.query<{ total: string }>("SELECT count(*)::text AS total FROM customers"),
      client.query<{
        id: string;
        full_name: string | null;
        email_normalized: string | null;
        marketing_consent: string;
        last_seen_at: string | null;
      }>(
        "SELECT id, full_name, email_normalized, marketing_consent, last_seen_at FROM customers ORDER BY last_seen_at DESC NULLS LAST, created_at DESC LIMIT 50"
      )
    ]);
    return { total: Number(count.rows[0]?.total ?? 0), customers: rows.rows };
  });

  return (
    <main className="min-h-screen px-5 py-7 sm:px-8 lg:px-10">
      <div className="mx-auto max-w-6xl">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div><div className="eyebrow mb-2">CUSTOMER INTELLIGENCE</div><h1 className="text-3xl font-semibold tracking-tight text-white">Customers</h1><p className="mt-2 text-sm text-slate-500">A consent-aware view of the people behind your commerce activity.</p></div>
          <Link href="/integrations" className="inline-flex items-center gap-2 rounded-xl border border-emerald-300/20 bg-emerald-300/[0.07] px-4 py-2.5 text-xs font-semibold text-emerald-200 hover:bg-emerald-300/[0.12]">Connect a store <ArrowUpRight size={14}/></Link>
        </div>

        <div className="mb-5 grid gap-3 sm:grid-cols-3">
          <div className="surface rounded-2xl p-5"><div className="mb-3 flex items-center justify-between text-xs text-slate-400">Total customers <Users size={15} className="text-emerald-300"/></div><div className="text-3xl font-semibold text-white">{data.total.toLocaleString()}</div><div className="mt-2 text-[10px] text-slate-600">Synced from connected commerce sources</div></div>
          <div className="surface rounded-2xl p-5"><div className="mb-3 text-xs text-slate-400">Consent status</div><div className="text-3xl font-semibold text-white">—</div><div className="mt-2 text-[10px] text-slate-600">Shown after consent records are synced</div></div>
          <div className="surface rounded-2xl p-5"><div className="mb-3 text-xs text-slate-400">Repeat customers</div><div className="text-3xl font-semibold text-white">—</div><div className="mt-2 text-[10px] text-slate-600">Calculated from verified order history</div></div>
        </div>

        <section className="surface overflow-hidden rounded-2xl">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] px-5 py-4">
            <div><h2 className="text-sm font-semibold text-slate-100">Customer directory</h2><p className="mt-1 text-[10px] text-slate-500">Latest 50 customer records</p></div>
            <div className="flex items-center gap-2 rounded-lg border border-white/[0.08] bg-white/[0.025] px-3 py-2 text-[10px] text-slate-500"><Search size={13}/> Search will be enabled after data sync</div>
          </div>
          {data.customers.length === 0 ? <div className="flex flex-col items-center px-6 py-16 text-center">
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-white/[0.08] bg-white/[0.03] text-slate-400"><Users size={23}/></div>
            <h3 className="text-sm font-semibold text-slate-200">No customer records yet</h3>
            <p className="mt-2 max-w-md text-xs leading-6 text-slate-500">This workspace is connected to a live database, but no store has synced customer data yet. Connect a commerce source to populate this directory.</p>
            <Link href="/integrations" className="mt-5 inline-flex items-center gap-2 rounded-lg bg-emerald-300 px-4 py-2.5 text-xs font-semibold text-[#071411]">Set up an integration <ArrowUpRight size={13}/></Link>
          </div> : <div className="overflow-x-auto">
            <table className="w-full min-w-[650px] text-left text-xs">
              <thead className="bg-white/[0.025] text-[10px] uppercase tracking-wider text-slate-500"><tr><th className="px-5 py-3 font-medium">Customer</th><th className="px-5 py-3 font-medium">Consent</th><th className="px-5 py-3 font-medium">Last seen</th></tr></thead>
              <tbody className="divide-y divide-white/[0.06]">{data.customers.map(customer=><tr key={customer.id} className="hover:bg-white/[0.02]"><td className="px-5 py-4"><div className="font-medium text-slate-200">{customer.full_name || "Unnamed customer"}</div><div className="mt-1 text-[10px] text-slate-500">{customer.email_normalized || "No email recorded"}</div></td><td className="px-5 py-4"><span className="rounded-full border border-white/[0.08] px-2.5 py-1 text-[10px] text-slate-400">{customer.marketing_consent}</span></td><td className="px-5 py-4 text-slate-500">{customer.last_seen_at ? new Date(customer.last_seen_at).toLocaleDateString() : "—"}</td></tr>)}</tbody>
            </table>
          </div>}
        </section>
        <div className="mt-5 flex items-center gap-2 text-[10px] text-slate-600"><ArrowDownLeft size={12}/> Customer data is tenant-scoped and filtered by verified workspace membership.</div>
      </div>
    </main>
  );
}
