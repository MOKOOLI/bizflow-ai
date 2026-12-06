import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowUpRight, Bot, Clock3, Workflow, Zap } from "lucide-react";
import { auth } from "@/lib/auth/server";
import { query, withTenant } from "@/lib/db";

export const dynamic = "force-dynamic";

export default async function AutomationsPage() {
  const { data: session } = await auth.getSession();
  if (!session?.user?.id) redirect("/auth/sign-in");
  const [account] = await query<{ id: string; primary_organization_id: string | null }>`
    SELECT id, primary_organization_id FROM app_users WHERE auth_subject = ${session.user.id} LIMIT 1
  `;
  if (!account?.primary_organization_id) redirect("/onboarding");

  const data = await withTenant(account.id, account.primary_organization_id, async (client) => {
    const result = await client.query<{
      id: string;
      name: string;
      description: string | null;
      trigger_type: string;
      status: string;
      updated_at: string;
    }>(
      "SELECT id, name, description, trigger_type, status, updated_at FROM workflows ORDER BY updated_at DESC LIMIT 50"
    );
    const approvals = await client.query<{ total: string }>("SELECT count(*)::text AS total FROM approval_requests WHERE status = 'pending'");
    return { workflows: result.rows, pendingApprovals: Number(approvals.rows[0]?.total ?? 0) };
  });
  const workflows = data.workflows;

  return (
    <main className="min-h-screen px-5 py-7 sm:px-8 lg:px-10">
      <div className="mx-auto max-w-6xl">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div><div className="eyebrow mb-2">REVENUE WORKFLOWS</div><h1 className="text-3xl font-semibold tracking-tight text-white">Automations</h1><p className="mt-2 text-sm text-slate-500">Build reliable follow-ups with approvals, retries, and measurable outcomes.</p></div>
          <span className="rounded-full border border-amber-300/20 bg-amber-300/[0.06] px-3 py-1.5 text-[10px] font-medium text-amber-200">AUTOMATION BUILDER IN DEVELOPMENT</span>
        </div>

        <div className="grid gap-3 sm:grid-cols-3">
          <div className="surface rounded-2xl p-5"><div className="mb-3 text-xs text-slate-400">Total workflows</div><div className="text-3xl font-semibold text-white">{workflows.length}</div><div className="mt-2 text-[10px] text-slate-600">Stored in this workspace</div></div>
          <div className="surface rounded-2xl p-5"><div className="mb-3 text-xs text-slate-400">Active workflows</div><div className="text-3xl font-semibold text-white">{workflows.filter(x=>x.status==="active").length}</div><div className="mt-2 text-[10px] text-slate-600">Only enabled workflows</div></div>
          <div className="surface rounded-2xl p-5"><div className="mb-3 text-xs text-slate-400">Pending approvals</div><div className="text-3xl font-semibold text-white">{data.pendingApprovals}</div><div className="mt-2 text-[10px] text-slate-600"><Link href="/opportunities" className="text-emerald-300 hover:underline">Review opportunity approvals</Link></div></div>
        </div>

        <section className="surface mt-5 overflow-hidden rounded-2xl">
          <div className="border-b border-white/[0.07] px-5 py-4"><h2 className="text-sm font-semibold text-slate-100">Workflow library</h2><p className="mt-1 text-[10px] text-slate-500">Live records from your workspace database</p></div>
          {workflows.length === 0 ? <div className="flex flex-col items-center px-6 py-16 text-center">
            <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl border border-white/[0.08] bg-white/[0.03] text-emerald-200"><Workflow size={23}/></div>
            <h3 className="text-sm font-semibold text-slate-200">No workflows created yet</h3>
            <p className="mt-2 max-w-md text-xs leading-6 text-slate-500">We’re starting with one high-value workflow: an approved, consent-aware follow-up for abandoned checkouts. It will go live after the first commerce event source is connected.</p>
            <div className="mt-5 flex flex-wrap justify-center gap-2"><Link href="/integrations" className="inline-flex items-center gap-2 rounded-lg bg-emerald-300 px-4 py-2.5 text-xs font-semibold text-[#071411]">Connect commerce data <ArrowUpRight size={13}/></Link><span className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-4 py-2.5 text-xs text-slate-400"><Clock3 size={13}/> Approval controls planned</span></div>
          </div> : <div className="divide-y divide-white/[0.06]">{workflows.map(item=><div key={item.id} className="flex flex-wrap items-center gap-4 px-5 py-4"><div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-300/[0.08] text-emerald-200"><Bot size={16}/></div><div className="min-w-0 flex-1"><div className="text-xs font-medium text-slate-200">{item.name}</div><div className="mt-1 text-[10px] text-slate-500">{item.description || item.trigger_type}</div></div><span className="rounded-full border border-white/[0.08] px-2.5 py-1 text-[10px] text-slate-400">{item.status}</span><span className="text-[10px] text-slate-600">{new Date(item.updated_at).toLocaleDateString()}</span></div>)}</div>}
        </section>
      </div>
    </main>
  );
}
