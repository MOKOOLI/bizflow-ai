import { redirect } from "next/navigation";
import { ArrowUpRight, CheckCircle2, Clock3, Plug, ShieldCheck, ShieldOff } from "lucide-react";
import { auth } from "@/lib/auth/server";
import { query, withTenant } from "@/lib/db";
import { WebhookConnector } from "./webhook-connector";
import { IntegrationHealth } from "./integration-health";
import { ConnectionActions } from "./connection-actions";

export const dynamic = "force-dynamic";

export default async function IntegrationsPage() {
  const { data: session } = await auth.getSession();
  if (!session?.user?.id) redirect("/auth/sign-in");
  const [account] = await query<{ id: string; primary_organization_id: string | null }>`
    SELECT id, primary_organization_id FROM app_users WHERE auth_subject = ${session.user.id} LIMIT 1
  `;
  if (!account?.primary_organization_id) redirect("/onboarding");

  const { connections, canManageConnections } = await withTenant(account.id, account.primary_organization_id, async (client) => {
    const [membership, result] = await Promise.all([
      client.query<{ role: string }>(
        "SELECT role FROM organization_memberships WHERE organization_id = $1 AND user_id = $2 LIMIT 1",
        [account.primary_organization_id, account.id]
      ),
      client.query<{
        id: string;
        display_name: string;
        provider: string;
        status: string;
        last_event_at: string | null;
        created_at: string;
      }>(
        "SELECT id, display_name, provider, status, last_event_at, created_at FROM store_connections ORDER BY created_at DESC"
      )
    ]);
    return {
      connections: result.rows,
      canManageConnections: ["owner", "admin"].includes(membership.rows[0]?.role ?? "")
    };
  });

  return (
    <main className="min-h-screen px-5 py-7 sm:px-8 lg:px-10">
      <div className="mx-auto max-w-6xl">
        <div className="mb-8"><div className="eyebrow mb-2">DATA CONNECTIONS</div><h1 className="text-3xl font-semibold tracking-tight text-white">Integrations</h1><p className="mt-2 text-sm text-slate-500">Bring verified commerce events into your BizFlow workspace.</p></div>

        <div className="mb-5 grid gap-3 sm:grid-cols-3">
          <div className="surface rounded-2xl p-5"><div className="mb-3 flex items-center justify-between text-xs text-slate-400">Connected sources <Plug size={15} className="text-emerald-300"/></div><div className="text-3xl font-semibold text-white">{connections.filter(x=>x.status==="active").length}</div><div className="mt-2 text-[10px] text-slate-600">At least one valid signed event received</div></div>
          <div className="surface rounded-2xl p-5"><div className="mb-3 text-xs text-slate-400">Awaiting first event</div><div className="text-3xl font-semibold text-white">{connections.filter(x=>x.status==="pending").length}</div><div className="mt-2 text-[10px] text-slate-600">Endpoints created, not yet verified</div></div>
          <div className="surface rounded-2xl p-5"><div className="mb-3 text-xs text-slate-400">Security model</div><div className="mt-1 flex items-center gap-2 text-lg font-semibold text-white"><ShieldCheck size={18} className="text-emerald-300"/> HMAC verified</div><div className="mt-2 text-[10px] text-slate-600">AES-256-GCM secrets at rest</div></div>
        </div>

        <IntegrationHealth />

        <WebhookConnector/>

        <section className="surface mt-5 overflow-hidden rounded-2xl">
          <div className="border-b border-white/[0.07] px-5 py-4"><h2 className="text-sm font-semibold text-slate-100">Your connections</h2><p className="mt-1 text-[10px] text-slate-500">Connection status is updated only after a valid signed event is received.</p></div>
          {connections.length === 0 ? <div className="px-5 py-10 text-center text-xs text-slate-500">No commerce endpoints created yet.</div> : <div className="divide-y divide-white/[0.06]">{connections.map(connection=><div key={connection.id} className="flex flex-wrap items-center gap-3 px-5 py-4"><div className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/[0.04] text-slate-300"><Plug size={15}/></div><div className="min-w-0 flex-1"><div className="text-xs font-medium text-slate-200">{connection.display_name}</div><div className="mt-1 text-[10px] text-slate-500">{connection.provider.replace("_"," ")} · created {new Date(connection.created_at).toLocaleDateString()}</div></div><span className={connection.status==="active" ? "inline-flex items-center gap-1 rounded-full border border-emerald-300/20 bg-emerald-300/[0.06] px-2.5 py-1 text-[10px] text-emerald-200" : connection.status==="revoked" ? "inline-flex items-center gap-1 rounded-full border border-rose-300/20 bg-rose-300/[0.06] px-2.5 py-1 text-[10px] text-rose-200" : "inline-flex items-center gap-1 rounded-full border border-amber-300/20 bg-amber-300/[0.06] px-2.5 py-1 text-[10px] text-amber-200"}>{connection.status==="active" ? <CheckCircle2 size={11}/> : connection.status==="revoked" ? <ShieldOff size={11}/> : <Clock3 size={11}/>}{connection.status}</span><div className="w-full text-[10px] text-slate-600 sm:w-auto">{connection.last_event_at ? `Last event ${new Date(connection.last_event_at).toLocaleString()}` : "Waiting for first signed event"}</div>{canManageConnections && connection.provider === "custom_webhook" && <ConnectionActions connectionId={connection.id} status={connection.status}/>}</div>)}</div>}
        </section>

        <section className="mt-5 grid gap-3 md:grid-cols-2">
          <div className="surface rounded-2xl p-5"><h3 className="text-xs font-semibold text-slate-100">Shopify (planned)</h3><p className="mt-2 text-[11px] leading-5 text-slate-500">Shopify signs webhooks with an app-level secret, not the per-endpoint secret generated here. A dedicated Shopify app integration is planned; do not use this endpoint for Shopify yet.</p><a href="https://help.shopify.com/en/manual/fulfillment/setup/notifications/webhooks" target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center gap-1 text-[10px] font-medium text-emerald-300">Shopify webhook guide <ArrowUpRight size={11}/></a></div>
          <div className="surface rounded-2xl p-5"><h3 className="text-xs font-semibold text-slate-100">WooCommerce</h3><p className="mt-2 text-[11px] leading-5 text-slate-500">Create a webhook in WooCommerce Settings → Advanced → Webhooks, paste the endpoint URL and generated secret. BizFlow verifies the WooCommerce HMAC signature before accepting an event.</p><a href="https://woocommerce.com/document/webhooks/" target="_blank" rel="noreferrer" className="mt-3 inline-flex items-center gap-1 text-[10px] font-medium text-emerald-300">WooCommerce webhook guide <ArrowUpRight size={11}/></a></div>
        </section>
        <p className="mt-5 text-[10px] leading-5 text-slate-600">Current ingestion stores signed order and customer events in your tenant-scoped event ledger. It does not yet send customer messages or trigger revenue-recovery automations; those require the next workflow-engine release.</p>
      </div>
    </main>
  );
}
