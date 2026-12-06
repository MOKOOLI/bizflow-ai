import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowDownLeft, ArrowUpRight, Search, Users, UserPlus, ShieldCheck } from "lucide-react";
import { auth } from "@/lib/auth/server";
import { query, withTenant } from "@/lib/db";
import { createCustomer } from "./actions";
import CustomerValueIntelligence from "./customer-value-intelligence";

export const dynamic = "force-dynamic";

type CustomerRow = {
  id: string;
  full_name: string | null;
  email_normalized: string | null;
  phone_e164: string | null;
  marketing_consent: string;
  last_seen_at: string | null;
  created_at: string;
};

export default async function CustomersPage({
  searchParams
}: {
  searchParams: Promise<{ q?: string; created?: string; duplicate?: string }>;
}) {
  const params = await searchParams;
  const search = (params.q ?? "").trim().slice(0, 100);
  const { data: session } = await auth.getSession();
  if (!session?.user?.id) redirect("/auth/sign-in");
  const [account] = await query<{ id: string; primary_organization_id: string | null }>`
    SELECT id, primary_organization_id FROM app_users WHERE auth_subject = ${session.user.id} LIMIT 1
  `;
  if (!account?.primary_organization_id) redirect("/onboarding");

  const data = await withTenant(account.id, account.primary_organization_id, async (client) => {
    const [summary, rows] = await Promise.all([
      client.query<{ total: string; granted: string; unknown: string; withdrawn: string }>(
        `SELECT count(*)::text AS total,
          count(*) FILTER (WHERE marketing_consent = 'granted')::text AS granted,
          count(*) FILTER (WHERE marketing_consent = 'unknown')::text AS unknown,
          count(*) FILTER (WHERE marketing_consent = 'withdrawn')::text AS withdrawn
         FROM customers`
      ),
      client.query<CustomerRow>(
        `SELECT id, full_name, email_normalized, phone_e164, marketing_consent, last_seen_at, created_at
         FROM customers
         WHERE ($1 = '' OR coalesce(full_name, '') ILIKE '%' || $1 || '%'
           OR coalesce(email_normalized, '') ILIKE '%' || $1 || '%'
           OR coalesce(phone_e164, '') ILIKE '%' || $1 || '%')
         ORDER BY coalesce(last_seen_at, created_at) DESC
         LIMIT 50`,
        [search]
      )
    ]);
    return { summary: summary.rows[0], customers: rows.rows };
  });

  const total = Number(data.summary?.total ?? 0);
  const granted = Number(data.summary?.granted ?? 0);
  const unknown = Number(data.summary?.unknown ?? 0);
  const withdrawn = Number(data.summary?.withdrawn ?? 0);

  return (
    <main className="min-h-screen px-5 py-7 sm:px-8 lg:px-10">
      <div className="mx-auto max-w-6xl">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div><div className="eyebrow mb-2">CUSTOMER INTELLIGENCE</div><h1 className="text-3xl font-semibold tracking-tight text-white">Customers</h1><p className="mt-2 text-sm text-slate-500">A consent-aware customer directory for your revenue operations.</p></div>
          <Link href="/integrations" className="inline-flex items-center gap-2 rounded-xl border border-white/10 px-4 py-2.5 text-xs font-semibold text-slate-300 hover:bg-white/[0.04]">Connect a store <ArrowUpRight size={14}/></Link>
        </div>

        {params.created === "1" && <div role="status" className="mb-4 rounded-xl border border-emerald-300/20 bg-emerald-300/[0.06] px-4 py-3 text-xs text-emerald-200">Customer record created and added to your workspace.</div>}
        {params.duplicate === "1" && <div role="status" className="mb-4 rounded-xl border border-amber-300/20 bg-amber-300/[0.06] px-4 py-3 text-xs text-amber-200">A customer with this email or phone already exists in this workspace.</div>}

        <div className="mb-5 grid gap-3 sm:grid-cols-3">
          <div className="surface rounded-2xl p-5"><div className="mb-3 flex items-center justify-between text-xs text-slate-400">Total customers <Users size={15} className="text-emerald-300"/></div><div className="text-3xl font-semibold text-white">{total.toLocaleString()}</div><div className="mt-2 text-[10px] text-slate-600">Live records in this workspace</div></div>
          <div className="surface rounded-2xl p-5"><div className="mb-3 text-xs text-slate-400">Marketing consent granted</div><div className="text-3xl font-semibold text-white">{granted.toLocaleString()}</div><div className="mt-2 text-[10px] text-slate-600">Explicitly recorded opt-in</div></div>
          <div className="surface rounded-2xl p-5"><div className="mb-3 text-xs text-slate-400">Consent needs attention</div><div className="text-3xl font-semibold text-white">{(unknown + withdrawn).toLocaleString()}</div><div className="mt-2 text-[10px] text-slate-600">{unknown} unknown · {withdrawn} withdrawn</div></div>
        </div>

        <CustomerValueIntelligence />

        <section className="surface mb-5 rounded-2xl p-5 sm:p-6">
          <div className="mb-4 flex items-center gap-2"><UserPlus size={16} className="text-emerald-300"/><h2 className="text-sm font-semibold text-slate-100">Add a customer</h2></div>
          <form action={createCustomer} className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
            <label className="block"><span className="mb-2 block text-[10px] font-medium text-slate-400">Full name</span><input name="fullName" maxLength={120} placeholder="Alex Morgan" className="w-full rounded-xl border border-white/10 bg-white/[0.035] px-3.5 py-3 text-xs text-white outline-none placeholder:text-slate-600 focus:border-emerald-300/40"/></label>
            <label className="block"><span className="mb-2 block text-[10px] font-medium text-slate-400">Email</span><input name="email" type="email" placeholder="alex@company.com" className="w-full rounded-xl border border-white/10 bg-white/[0.035] px-3.5 py-3 text-xs text-white outline-none placeholder:text-slate-600 focus:border-emerald-300/40"/></label>
            <label className="block"><span className="mb-2 block text-[10px] font-medium text-slate-400">Phone (E.164)</span><input name="phone" type="tel" placeholder="+14155550123" className="w-full rounded-xl border border-white/10 bg-white/[0.035] px-3.5 py-3 text-xs text-white outline-none placeholder:text-slate-600 focus:border-emerald-300/40"/></label>
            <label className="block"><span className="mb-2 block text-[10px] font-medium text-slate-400">Marketing consent</span><select name="marketingConsent" defaultValue="unknown" className="w-full rounded-xl border border-white/10 bg-[#101c20] px-3.5 py-3 text-xs text-slate-200 outline-none focus:border-emerald-300/40"><option value="unknown">Unknown — do not message</option><option value="granted">Granted — explicit opt-in</option><option value="denied">Denied</option><option value="withdrawn">Withdrawn</option></select></label>
            <div className="flex flex-wrap items-center justify-between gap-3 md:col-span-2 xl:col-span-4"><div className="space-y-2"><p className="flex items-center gap-2 text-[10px] text-slate-500"><ShieldCheck size={13} className="text-emerald-300"/> New records default to no marketing permission. Every creation is audit-logged.</p><label className="flex items-center gap-2 text-[10px] text-slate-400"><input type="checkbox" name="consentConfirmed" className="accent-emerald-300"/> I have documented explicit opt-in if I select “Granted”</label></div><button className="inline-flex items-center gap-2 rounded-lg bg-emerald-300 px-4 py-2.5 text-xs font-semibold text-[#071411] hover:bg-emerald-200">Add customer <UserPlus size={13}/></button></div>
          </form>
        </section>

        <section className="surface overflow-hidden rounded-2xl">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.07] px-5 py-4">
            <div><h2 className="text-sm font-semibold text-slate-100">Customer directory</h2><p className="mt-1 text-[10px] text-slate-500">Showing {data.customers.length} of {total} records</p></div>
            <form method="get" className="flex items-center gap-2 rounded-lg border border-white/[0.08] bg-white/[0.025] px-3 py-1.5"><Search size={13} className="text-slate-500"/><input name="q" defaultValue={search} placeholder="Search name, email or phone" className="w-44 bg-transparent py-1 text-[10px] text-slate-200 outline-none placeholder:text-slate-600 sm:w-56"/><button className="text-[10px] font-medium text-emerald-300">Search</button></form>
          </div>
          {data.customers.length === 0 ? <div className="flex flex-col items-center px-6 py-16 text-center">
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-white/[0.08] bg-white/[0.03] text-slate-400"><Users size={23}/></div>
            <h3 className="text-sm font-semibold text-slate-200">{search ? "No matching customers" : "No customer records yet"}</h3>
            <p className="mt-2 max-w-md text-xs leading-6 text-slate-500">{search ? "Try another name, email, or phone number." : "Add your first customer manually or connect a commerce source to sync records automatically."}</p>
            {!search && <Link href="/integrations" className="mt-5 inline-flex items-center gap-2 rounded-lg border border-white/10 px-4 py-2.5 text-xs font-semibold text-slate-300">Connect a store <ArrowUpRight size={13}/></Link>}
          </div> : <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-xs">
              <thead className="bg-white/[0.025] text-[10px] uppercase tracking-wider text-slate-500"><tr><th className="px-5 py-3 font-medium">Customer</th><th className="px-5 py-3 font-medium">Contact</th><th className="px-5 py-3 font-medium">Marketing consent</th><th className="px-5 py-3 font-medium">Last activity</th></tr></thead>
              <tbody className="divide-y divide-white/[0.06]">{data.customers.map(customer=><tr key={customer.id} className="hover:bg-white/[0.02]"><td className="px-5 py-4"><div className="font-medium text-slate-200">{customer.full_name || "Unnamed customer"}</div><div className="mt-1 text-[10px] text-slate-600">Added {new Date(customer.created_at).toLocaleDateString()}</div></td><td className="px-5 py-4"><div className="text-slate-300">{customer.email_normalized || "—"}</div><div className="mt-1 text-[10px] text-slate-500">{customer.phone_e164 || "No phone"}</div></td><td className="px-5 py-4"><span className={customer.marketing_consent === "granted" ? "rounded-full border border-emerald-300/20 bg-emerald-300/[0.06] px-2.5 py-1 text-[10px] text-emerald-200" : "rounded-full border border-white/[0.08] px-2.5 py-1 text-[10px] text-slate-400"}>{customer.marketing_consent}</span></td><td className="px-5 py-4 text-slate-500">{customer.last_seen_at ? new Date(customer.last_seen_at).toLocaleDateString() : "No activity yet"}</td></tr>)}</tbody>
            </table>
          </div>}
        </section>
        <div className="mt-5 flex items-center gap-2 text-[10px] text-slate-600"><ArrowDownLeft size={12}/> Customer data is tenant-scoped and filtered by verified workspace membership.</div>
      </div>
    </main>
  );
}
