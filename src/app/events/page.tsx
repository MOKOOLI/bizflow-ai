import Link from "next/link";
import { redirect } from "next/navigation";
import { Activity, ArrowUpRight, Clock3, Database, ShieldCheck } from "lucide-react";
import { auth } from "@/lib/auth/server";
import { query, withTenant } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function EventsPage() {
  const { data: session } = await auth.getSession();
  if (!session?.user?.id) redirect("/auth/sign-in");
  const [account] = await query<{ id: string; primary_organization_id: string | null }>`
    SELECT id, primary_organization_id FROM app_users WHERE auth_subject = ${session.user.id} LIMIT 1
  `;
  if (!account?.primary_organization_id) redirect("/onboarding");

  const data = await withTenant(account.id, account.primary_organization_id, async (client) => {
    const [count, rows, health] = await Promise.all([
      client.query<{ total: string }>("SELECT count(*)::text AS total FROM commerce_events"),
      client.query<{
        id: string;
        event_type: string;
        provider_event_id: string;
        processing_status: string;
        occurred_at: string;
        received_at: string;
        source_name: string;
      }>(
        `SELECT e.id, e.event_type, e.provider_event_id, e.processing_status,
                e.occurred_at, e.received_at, s.display_name AS source_name
         FROM commerce_events e
         JOIN store_connections s ON s.id = e.store_connection_id
         ORDER BY e.received_at DESC
         LIMIT 100`
      ),
      client.query<{
        active_sources: string;
        invalid_signatures: string;
        duplicate_deliveries: string;
        last_invalid_signature_at: string | null;
        last_duplicate_delivery_at: string | null;
      }>(
        `SELECT
           count(*) FILTER (WHERE status = 'active')::text AS active_sources,
           COALESCE(sum(invalid_signature_count), 0)::text AS invalid_signatures,
           COALESCE(sum(duplicate_delivery_count), 0)::text AS duplicate_deliveries,
           max(last_invalid_signature_at) AS last_invalid_signature_at,
           max(last_duplicate_delivery_at) AS last_duplicate_delivery_at
         FROM store_connections`
      )
    ]);
    return {
      total: Number(count.rows[0]?.total ?? 0),
      events: rows.rows,
      health: {
        active_sources: Number(health.rows[0]?.active_sources ?? 0),
        invalid_signatures: Number(health.rows[0]?.invalid_signatures ?? 0),
        duplicate_deliveries: Number(health.rows[0]?.duplicate_deliveries ?? 0),
        last_invalid_signature_at: health.rows[0]?.last_invalid_signature_at ?? null,
        last_duplicate_delivery_at: health.rows[0]?.last_duplicate_delivery_at ?? null
      }
    };
  });

  return (
    <main className="min-h-screen px-5 py-7 sm:px-8 lg:px-10">
      <div className="mx-auto max-w-6xl">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div><div className="eyebrow mb-2">EVENT OBSERVABILITY</div><h1 className="text-3xl font-semibold tracking-tight text-white">Event ledger</h1><p className="mt-2 text-sm text-slate-500">A traceable record of commerce signals received by this workspace.</p></div>
          <Link href="/integrations" className="inline-flex items-center gap-2 rounded-xl border border-emerald-300/20 bg-emerald-300/[0.07] px-4 py-2.5 text-xs font-semibold text-emerald-200">Manage sources <ArrowUpRight size={14}/></Link>
        </div>
        <div className="mb-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <div className="surface rounded-2xl p-5"><div className="mb-3 flex items-center justify-between text-xs text-slate-400">Events received <Database size={15} className="text-emerald-300"/></div><div className="text-3xl font-semibold text-white">{data.total.toLocaleString()}</div><div className="mt-2 text-[10px] text-slate-600">Stored in this workspace</div></div>
          <div className="surface rounded-2xl p-5"><div className="mb-3 flex items-center justify-between text-xs text-slate-400">Active sources <Activity size={15} className="text-emerald-300"/></div><div className="text-3xl font-semibold text-white">{data.health.active_sources.toLocaleString()}</div><div className="mt-2 text-[10px] text-slate-600">Connected and accepting events</div></div>
          <div className="surface rounded-2xl p-5"><div className="mb-3 flex items-center justify-between text-xs text-slate-400">Rejected signatures <ShieldCheck size={15} className={data.health.invalid_signatures > 0 ? "text-amber-300" : "text-emerald-300"}/></div><div className={`text-3xl font-semibold ${data.health.invalid_signatures > 0 ? "text-amber-200" : "text-white"}`}>{data.health.invalid_signatures.toLocaleString()}</div><div className="mt-2 text-[10px] text-slate-600">{data.health.last_invalid_signature_at ? `Last: ${new Date(data.health.last_invalid_signature_at).toLocaleString()}` : "No invalid signatures recorded"}</div></div>
          <div className="surface rounded-2xl p-5"><div className="mb-3 flex items-center justify-between text-xs text-slate-400">Duplicate deliveries <Clock3 size={15} className="text-sky-300"/></div><div className="text-3xl font-semibold text-white">{data.health.duplicate_deliveries.toLocaleString()}</div><div className="mt-2 text-[10px] text-slate-600">{data.health.last_duplicate_delivery_at ? `Last: ${new Date(data.health.last_duplicate_delivery_at).toLocaleString()}` : "No duplicate deliveries recorded"}</div></div>
        </div>
        <section className="surface overflow-hidden rounded-2xl">
          <div className="border-b border-white/[0.07] px-5 py-4"><h2 className="text-sm font-semibold text-slate-100">Recent events</h2><p className="mt-1 text-[10px] text-slate-500">Latest 100 records · newest first</p></div>
          {data.events.length === 0 ? <div className="flex flex-col items-center px-6 py-16 text-center"><div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-white/[0.08] bg-white/[0.03] text-slate-400"><Activity size={23}/></div><h3 className="text-sm font-semibold text-slate-200">Waiting for the first event</h3><p className="mt-2 max-w-md text-xs leading-6 text-slate-500">Once a store sends a valid signed webhook, the event will appear here with its source and processing status.</p><Link href="/integrations" className="mt-5 inline-flex items-center gap-2 rounded-lg bg-emerald-300 px-4 py-2.5 text-xs font-semibold text-[#071411]">Set up a source <ArrowUpRight size={13}/></Link></div> : <div className="overflow-x-auto"><table className="w-full min-w-[760px] text-left text-xs"><thead className="bg-white/[0.025] text-[10px] uppercase tracking-wider text-slate-500"><tr><th className="px-5 py-3 font-medium">Event</th><th className="px-5 py-3 font-medium">Source</th><th className="px-5 py-3 font-medium">Status</th><th className="px-5 py-3 font-medium">Occurred</th><th className="px-5 py-3 font-medium">Received</th></tr></thead><tbody className="divide-y divide-white/[0.06]">{data.events.map(event=><tr key={event.id} className="hover:bg-white/[0.02]"><td className="px-5 py-4"><div className="font-medium text-slate-200">{event.event_type}</div><div className="mt-1 text-[9px] text-slate-600">{event.provider_event_id}</div></td><td className="px-5 py-4 text-slate-400">{event.source_name}</td><td className="px-5 py-4"><span className="rounded-full border border-white/[0.08] px-2.5 py-1 text-[10px] text-slate-400">{event.processing_status}</span></td><td className="px-5 py-4 text-slate-500">{new Date(event.occurred_at).toLocaleString()}</td><td className="px-5 py-4 text-slate-500">{new Date(event.received_at).toLocaleString()}</td></tr>)}</tbody></table></div>}
        </section>
        <div className="mt-5 flex items-center gap-2 text-[10px] text-slate-600"><Clock3 size={12}/> Event payloads are stored for audit and processing; no outbound customer messages are sent yet.</div>
      </div>
    </main>
  );
}
