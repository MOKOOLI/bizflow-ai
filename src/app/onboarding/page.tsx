import { redirect } from "next/navigation";
import { auth } from "@/lib/auth/server";
import { query } from "@/lib/db";
import { createWorkspace } from "./actions";
import { ArrowRight, Building2, ShieldCheck, Zap } from "lucide-react";

export const dynamic = "force-dynamic";

export default async function OnboardingPage() {
  const { data: session } = await auth.getSession();
  if (!session?.user?.id) redirect("/auth/sign-in");

  const [user] = await query<{ primary_organization_id: string | null }>`
    SELECT primary_organization_id FROM app_users WHERE auth_subject = ${session.user.id} LIMIT 1
  `;
  if (user?.primary_organization_id) redirect("/");

  return (
    <main className="relative flex min-h-screen items-center justify-center overflow-hidden px-4 py-12">
      <div className="pointer-events-none absolute left-1/4 top-0 h-96 w-96 rounded-full bg-emerald-300/[0.07] blur-3xl"/>
      <section className="surface relative w-full max-w-xl rounded-[28px] p-7 sm:p-10">
        <div className="mb-8 flex h-12 w-12 items-center justify-center rounded-2xl border border-emerald-300/20 bg-emerald-300/10 text-emerald-200"><Zap size={22}/></div>
        <div className="eyebrow mb-3">ONE LAST STEP</div>
        <h1 className="text-3xl font-semibold tracking-tight text-white">Create your workspace</h1>
        <p className="mt-3 text-sm leading-6 text-slate-400">This is where your store connections, customers, workflows, and team permissions will live.</p>
        <form action={createWorkspace} className="mt-8">
          <label className="mb-2 block text-xs font-medium text-slate-300" htmlFor="workspaceName">Business or workspace name</label>
          <div className="relative">
            <Building2 size={16} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500"/>
            <input id="workspaceName" name="workspaceName" required minLength={2} maxLength={80} placeholder="e.g. Northstar Commerce" className="w-full rounded-xl border border-white/10 bg-white/[0.035] py-3.5 pl-11 pr-4 text-sm text-white outline-none placeholder:text-slate-600 focus:border-emerald-300/50"/>
          </div>
          <div className="mt-4 flex items-start gap-2 rounded-xl border border-white/[0.07] bg-white/[0.025] p-3 text-[11px] leading-5 text-slate-500"><ShieldCheck size={14} className="mt-0.5 shrink-0 text-emerald-300"/> Your workspace is isolated from other businesses. You control who can access its customer and commerce data.</div>
          <button className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-300 px-4 py-3.5 text-sm font-semibold text-[#071411] transition hover:bg-emerald-200">Create workspace <ArrowRight size={15}/></button>
        </form>
      </section>
    </main>
  );
}
