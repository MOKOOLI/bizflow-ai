import { auth } from "@/lib/auth/server";
import { query, withTenant } from "@/lib/db";
import { redirect } from "next/navigation";
import {
  Activity, ArrowDownRight, ArrowUpRight, Bot, ChevronDown, CircleHelp,
  Clock3, Command, CreditCard, LayoutDashboard, LifeBuoy, Plug,
  Settings2, ShieldCheck, ShoppingBag, Sparkles, Users, Workflow, Radar,
  Zap, MoreHorizontal, CheckCircle2, AlertCircle
} from "lucide-react";

const nav = [
  { label: "Overview", icon: LayoutDashboard, active: true },
  { label: "Customers", icon: Users, href: "/customers" },
  { label: "Orders & revenue", icon: ShoppingBag, href: "/orders" },
  { label: "Opportunities", icon: Sparkles, href: "/opportunities" },
  { label: "Automations", icon: Workflow, href: "/automations" },
  { label: "Market intelligence", icon: Radar, href: "/market-intelligence" },
  { label: "Event ledger", icon: Activity, href: "/events" },
  { label: "AI assistant", icon: Bot, tag: "BETA" },
  { label: "Integrations", icon: Plug, href: "/integrations" }
];

const kpis = [
  { label: "Revenue influenced", value: "$12,840", change: "+12.8%", note: "vs. previous 30 days", positive: true, icon: CreditCard },
  { label: "Customers engaged", value: "1,284", change: "+8.2%", note: "vs. previous 30 days", positive: true, icon: Users },
  { label: "Recovery opportunities", value: "86", change: "12 need review", note: "across active workflows", positive: false, icon: ShoppingBag },
  { label: "Automation success", value: "94.6%", change: "+2.4%", note: "execution success rate", positive: true, icon: Activity }
];

const activities = [
  { title: "High-intent lead captured", detail: "Customer viewed a product 4 times", time: "2 min ago", status: "Ready for review", tone: "mint" },
  { title: "Checkout recovery drafted", detail: "Personalized follow-up prepared", time: "18 min ago", status: "Awaiting approval", tone: "amber" },
  { title: "Customer segment updated", detail: "Repeat-purchase likelihood: high", time: "43 min ago", status: "Completed", tone: "blue" },
  { title: "Workflow execution retried", detail: "Temporary provider timeout", time: "1 hr ago", status: "Recovered", tone: "mint" }
];

const bars = [34, 48, 41, 58, 52, 72, 63, 81, 69, 88, 76, 96, 83, 72, 91, 100, 86, 94, 78, 88, 70, 82, 91, 97];
const todayLabel = new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" }).format(new Date());
const currentYear = new Date().getFullYear();

export const dynamic = "force-dynamic";

export default async function Home() {
  const { data: session } = await auth.getSession();
  if (!session?.user?.id) redirect("/auth/sign-in");
  const [account] = await query<{ id: string; primary_organization_id: string | null }>`
    SELECT id, primary_organization_id FROM app_users WHERE auth_subject = ${session.user.id} LIMIT 1
  `;
  if (!account?.primary_organization_id) redirect("/onboarding");
  const [workspace] = await withTenant(account.id, account.primary_organization_id, async (client) => {
    const result = await client.query<{ name: string }>(
      "SELECT name FROM organizations WHERE id = $1 LIMIT 1",
      [account.primary_organization_id]
    );
    return result.rows;
  });
  const workspaceName = workspace?.name || "Your workspace";
  const displayName = session.user.name || session.user.email?.split("@")[0] || "there";
  return (
    <main className="min-h-screen">
      <div className="mx-auto flex min-h-screen max-w-[1600px]">
        <aside className="hidden w-[246px] shrink-0 border-r border-white/[0.07] px-5 py-7 lg:flex lg:flex-col">
          <div className="mb-11 flex items-center gap-3 px-2">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-300/20 bg-emerald-300/[0.09] text-emerald-200 shadow-glow">
              <Zap size={20} />
            </div>
            <div>
              <div className="text-[17px] font-semibold tracking-tight text-white">bizflow<span className="text-emerald-300">.</span></div>
              <div className="text-[10px] tracking-[.18em] text-slate-500">REVENUE OPERATIONS</div>
            </div>
          </div>

          <div className="mb-3 px-3 text-[10px] font-semibold uppercase tracking-[.18em] text-slate-600">Workspace</div>
          <button className="mb-8 flex w-full items-center justify-between rounded-xl border border-white/[0.08] bg-white/[0.025] px-3 py-3 text-left">
            <span className="flex items-center gap-2.5">
              <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-700/60 text-xs font-semibold text-slate-200">N</span>
              <span><span className="block text-xs font-medium text-slate-200">{workspaceName}</span><span className="mt-1 block text-[10px] text-slate-500">Workspace</span></span>
            </span>
            <ChevronDown size={14} className="text-slate-500" />
          </button>

          <div className="mb-3 px-3 text-[10px] font-semibold uppercase tracking-[.18em] text-slate-600">Manage</div>
          <nav className="space-y-1">
            {nav.map((item) => {
              const Icon = item.icon;
              return <a key={item.label} href={item.href || "#"} className={`flex items-center justify-between rounded-xl px-3 py-3 text-[13px] transition ${item.active ? "border border-emerald-300/10 bg-emerald-300/[0.08] text-emerald-200" : "text-slate-400 hover:bg-white/[0.04] hover:text-slate-100"}`}>
                <span className="flex items-center gap-3"><Icon size={16} />{item.label}</span>
                {item.tag && <span className="rounded bg-violet-400/10 px-1.5 py-0.5 text-[8px] font-bold tracking-wider text-violet-300">{item.tag}</span>}
              </a>;
            })}
          </nav>

          <div className="mt-auto">
            <div className="surface rounded-2xl p-4">
              <div className="mb-3 flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-300/10 text-emerald-200"><Sparkles size={16} /></div>
              <div className="text-xs font-semibold text-slate-100">Make every interaction count.</div>
              <p className="mt-1.5 text-[11px] leading-5 text-slate-500">Connect your store to turn customer signals into measurable growth.</p>
              <a href="#" className="mt-3 inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-300">Explore integrations <ArrowUpRight size={12} /></a>
            </div>
            <div className="mt-5 space-y-1">
              <a href="#" className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-xs text-slate-500 hover:bg-white/[0.04]"><Settings2 size={15}/> Settings</a>
              <a href="#" className="flex items-center gap-3 rounded-lg px-3 py-2.5 text-xs text-slate-500 hover:bg-white/[0.04]"><LifeBuoy size={15}/> Help & support</a>
            </div>
            <div className="mt-5 flex items-center gap-3 border-t border-white/[0.07] pt-5">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-gradient-to-br from-teal-300 to-cyan-700 text-[10px] font-bold text-slate-950">JD</div>
              <div className="min-w-0 flex-1"><div className="text-xs font-medium text-slate-200">{displayName}</div><div className="text-[10px] text-slate-500">Signed-in account</div></div>
              <MoreHorizontal size={16} className="text-slate-500" />
            </div>
          </div>
        </aside>

        <section className="min-w-0 flex-1 px-5 py-6 sm:px-8 lg:px-10 lg:py-8">
          <header className="mb-9 flex flex-wrap items-center justify-between gap-4">
            <div>
              <div className="eyebrow mb-2">{todayLabel.toUpperCase()}</div>
              <h1 className="text-2xl font-semibold tracking-tight text-white sm:text-[30px]">Good morning, {displayName} <span className="text-2xl">✦</span></h1>
              <p className="mt-1.5 text-xs text-slate-500 sm:text-sm">Here’s what’s happening across your revenue engine.</p>
            </div>
            <div className="flex items-center gap-2">
              <div className="hidden items-center gap-2 rounded-lg border border-amber-300/20 bg-amber-300/[0.07] px-3 py-2 text-[10px] font-medium text-amber-200 sm:flex"><span className="h-1.5 w-1.5 rounded-full bg-amber-300"/> DEMO DATA</div>
              <button className="flex items-center gap-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2.5 text-xs text-slate-300"><Clock3 size={14}/> Last 30 days <ChevronDown size={13}/></button>
              <button aria-label="Help" className="hidden rounded-lg border border-white/10 p-2.5 text-slate-400 sm:block"><CircleHelp size={15}/></button>
            </div>
          </header>

          <div className="mb-5 flex items-center justify-between">
            <div><h2 className="text-sm font-semibold text-slate-100">Revenue at a glance</h2><p className="mt-1 text-[11px] text-slate-500">A snapshot of your customer lifecycle performance</p></div>
            <span className="text-[10px] text-slate-600">DEMO WORKSPACE</span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {kpis.map((item) => {
              const Icon = item.icon;
              return <article key={item.label} className="surface rounded-2xl p-4 sm:p-5">
                <div className="mb-5 flex items-center justify-between"><span className="text-[11px] text-slate-400">{item.label}</span><span className="flex h-8 w-8 items-center justify-center rounded-lg border border-white/[0.06] bg-white/[0.025] text-emerald-200"><Icon size={15}/></span></div>
                <div className="text-[26px] font-semibold tracking-tight text-white">{item.value}</div>
                <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[10px]"><span className={item.positive ? "flex items-center gap-0.5 text-emerald-300" : "text-amber-300"}>{item.positive && <ArrowUpRight size={11} />}{item.change}</span><span className="text-slate-600">{item.note}</span></div>
              </article>;
            })}
          </div>

          <div className="mt-5 grid gap-5 xl:grid-cols-[1.65fr_1fr]">
            <article className="surface rounded-2xl p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div><h3 className="text-sm font-semibold text-slate-100">Revenue performance</h3><p className="mt-1 text-[11px] text-slate-500">Revenue influenced by BizFlow workflows</p></div>
                <button className="rounded-lg border border-white/[0.08] px-2.5 py-1.5 text-[10px] text-slate-400">Weekly <ChevronDown className="ml-1 inline" size={11}/></button>
              </div>
              <div className="mt-6 flex items-end gap-3"><span className="text-3xl font-semibold tracking-tight text-white">$12,840</span><span className="mb-1 flex items-center gap-1 text-[10px] text-emerald-300"><ArrowUpRight size={12}/> 12.8%</span></div>
              <div className="mt-7 flex h-36 items-end gap-[5px] border-b border-white/[0.07] pb-2 sm:gap-2">
                {bars.map((height, i) => <div key={i} className="group relative flex h-full flex-1 items-end"><div style={{height: `${height}%`}} className={`w-full rounded-t-[3px] transition-all group-hover:brightness-125 ${i === 15 ? "bg-emerald-300" : "bg-gradient-to-t from-teal-900/80 to-teal-400/70"}`}/></div>)}
              </div>
              <div className="mt-3 flex justify-between text-[9px] text-slate-600"><span>Sep 23</span><span>Sep 30</span><span>Oct 07</span><span>Oct 14</span><span>Oct 21</span></div>
              <div className="mt-5 flex flex-wrap gap-5 border-t border-white/[0.06] pt-4 text-[10px] text-slate-500"><span className="flex items-center gap-2"><i className="h-2 w-2 rounded-sm bg-emerald-300"/> Influenced revenue</span><span className="flex items-center gap-2"><i className="h-2 w-2 rounded-sm bg-teal-700"/> Previous period</span><span className="ml-auto text-slate-600">Illustrative demo series</span></div>
            </article>

            <article className="surface rounded-2xl p-5 sm:p-6">
              <div className="flex items-center justify-between"><div><h3 className="text-sm font-semibold text-slate-100">Automation health</h3><p className="mt-1 text-[11px] text-slate-500">Execution reliability</p></div><span className="rounded-lg bg-emerald-300/[0.08] p-2 text-emerald-200"><Activity size={15}/></span></div>
              <div className="my-7 flex items-center justify-center">
                <div className="relative flex h-36 w-36 items-center justify-center rounded-full" style={{background:"conic-gradient(#6ee7c1 0deg 340deg, rgba(255,255,255,.07) 340deg 360deg)"}}>
                  <div className="flex h-[118px] w-[118px] flex-col items-center justify-center rounded-full bg-[#0d191e]"><span className="text-3xl font-semibold text-white">94.6<span className="text-base text-emerald-300">%</span></span><span className="mt-1 text-[9px] uppercase tracking-widest text-slate-500">Success rate</span></div>
                </div>
              </div>
              <div className="space-y-3">
                <div className="flex items-center justify-between text-[11px]"><span className="flex items-center gap-2 text-slate-400"><CheckCircle2 size={13} className="text-emerald-300"/> Successful runs</span><span className="font-medium text-slate-200">1,842</span></div>
                <div className="flex items-center justify-between text-[11px]"><span className="flex items-center gap-2 text-slate-400"><AlertCircle size={13} className="text-amber-300"/> Needs attention</span><span className="font-medium text-slate-200">12</span></div>
                <div className="flex items-center justify-between text-[11px]"><span className="flex items-center gap-2 text-slate-400"><Clock3 size={13} className="text-sky-300"/> Avg. execution time</span><span className="font-medium text-slate-200">1.4 sec</span></div>
              </div>
            </article>
          </div>

          <div className="mt-5 grid gap-5 xl:grid-cols-[1.5fr_1fr]">
            <article className="surface rounded-2xl p-5 sm:p-6">
              <div className="mb-5 flex items-center justify-between"><div><h3 className="text-sm font-semibold text-slate-100">Recent activity</h3><p className="mt-1 text-[11px] text-slate-500">What your revenue engine has been working on</p></div><button className="text-[10px] font-medium text-emerald-300">View activity <ArrowUpRight className="ml-1 inline" size={12}/></button></div>
              <div className="divide-y divide-white/[0.06]">
                {activities.map((item) => <div key={item.title} className="flex flex-wrap items-center gap-3 py-3 first:pt-0 last:pb-0">
                  <div className={`h-2 w-2 shrink-0 rounded-full ${item.tone === "mint" ? "bg-emerald-300" : item.tone === "amber" ? "bg-amber-300" : "bg-sky-300"}`}/>
                  <div className="min-w-0 flex-1"><div className="text-[11px] font-medium text-slate-200">{item.title}</div><div className="mt-1 text-[10px] text-slate-500">{item.detail}</div></div>
                  <div className="text-right"><div className="text-[9px] text-slate-600">{item.time}</div><div className={`mt-1 text-[9px] ${item.tone === "amber" ? "text-amber-300" : "text-slate-400"}`}>{item.status}</div></div>
                </div>)}
              </div>
            </article>

            <article className="surface rounded-2xl p-5 sm:p-6">
              <div className="mb-5 flex items-center justify-between"><div><h3 className="text-sm font-semibold text-slate-100">Your growth playbook</h3><p className="mt-1 text-[11px] text-slate-500">Recommended next steps</p></div><Sparkles size={16} className="text-emerald-300"/></div>
              <div className="space-y-3">
                <div className="rounded-xl border border-emerald-300/15 bg-emerald-300/[0.045] p-3.5"><div className="flex items-center gap-2 text-[11px] font-medium text-emerald-200"><Sparkles size={13}/> Connect your commerce platform</div><p className="mt-1.5 text-[10px] leading-5 text-slate-400">Sync real customer and order events to activate revenue workflows.</p><a href="#" className="mt-2 inline-flex items-center gap-1 text-[10px] font-semibold text-emerald-300">Set up integration <ArrowUpRight size={11}/></a></div>
                <div className="rounded-xl border border-white/[0.07] p-3.5"><div className="flex items-center gap-2 text-[11px] font-medium text-slate-200"><ShieldCheck size={13} className="text-sky-300"/> Review approval settings</div><p className="mt-1.5 text-[10px] leading-5 text-slate-500">Keep discounts and customer-facing actions under your control.</p></div>
              </div>
              <div className="mt-5 flex items-center gap-2 border-t border-white/[0.06] pt-4 text-[9px] text-slate-600"><Command size={12}/> Press ⌘K to open quick actions <span className="ml-auto"><MoreHorizontal size={15}/></span></div>
            </article>
          </div>

          <footer className="mt-8 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.06] pt-5 text-[9px] text-slate-600"><span>© {currentYear} BizFlow AI. Built for measurable growth.</span><span className="flex items-center gap-3"><span>Privacy</span><span>Terms</span><span>System status</span></span></footer>
        </section>
      </div>
    </main>
  );
}
