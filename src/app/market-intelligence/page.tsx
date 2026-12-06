import Link from "next/link";
import { redirect } from "next/navigation";
import {
  Activity, ArrowUpRight, BarChart3, CheckCircle2, Compass,
  Globe2, Radar, Search, ShieldCheck, Sparkles, Target, TrendingUp
} from "lucide-react";
import { auth } from "@/lib/auth/server";
import { query } from "@/lib/db";
import MarketSignalSearch from "./market-signal-search";
import MarketWatchlist from "./market-watchlist";
import MarketSignalMonitor from "./market-signal-monitor";
import BusinessActionPlanner from "./business-action-planner";
import OpportunityThreatEngine from "./opportunity-threat-engine";
import RevenueOutcomesTracker from "./revenue-outcomes-tracker";

export const dynamic = "force-dynamic";

// Illustrative sample signals only. Replace with source-backed records before
// presenting this page as live market intelligence.
const signals = [
  { id: "SIG-001", sector: "E-commerce", title: "Rising demand for post-purchase automation", detail: "Illustrative signal: merchants are prioritizing retention workflows over broad chatbot rollouts.", impact: "High", confidence: "Medium", horizon: "Near term", score: 86 },
  { id: "SIG-002", sector: "Healthcare", title: "Administrative AI workflow adoption", detail: "Illustrative signal: documentation, intake coordination, and back-office workflows remain practical entry points.", impact: "High", confidence: "Medium", horizon: "Near term", score: 82 },
  { id: "SIG-003", sector: "B2B services", title: "AI-assisted lead qualification", detail: "Illustrative signal: small teams want faster qualification with a human review before outreach.", impact: "Medium", confidence: "Low", horizon: "Mid term", score: 74 },
  { id: "SIG-004", sector: "Pharma", title: "Safety information workflow support", detail: "Illustrative signal: structured intake, literature triage, and traceable review can reduce manual coordination.", impact: "High", confidence: "Medium", horizon: "Mid term", score: 79 }
];

const opportunities = [
  { title: "Commerce revenue recovery", market: "E-commerce", buyer: "Store owner / growth lead", problem: "Missed high-intent follow-ups", wedge: "Consent-aware recovery with approval", fit: "Strong", score: 91 },
  { title: "Clinical operations coordination", market: "Healthcare", buyer: "Clinic operations manager", problem: "Manual intake and document routing", wedge: "Human-reviewed administrative workflows", fit: "Promising", score: 84 },
  { title: "Pharma literature triage", market: "Pharma", buyer: "Drug safety / medical affairs", problem: "High-volume evidence screening", wedge: "Traceable AI-assisted triage", fit: "Promising", score: 81 }
];

export default async function MarketIntelligencePage() {
  const { data: session } = await auth.getSession();
  if (!session?.user?.id) redirect("/auth/sign-in");
  const [account] = await query<{ id: string; primary_organization_id: string | null }>`
    SELECT id, primary_organization_id FROM app_users WHERE auth_subject = ${session.user.id} LIMIT 1
  `;
  if (!account?.primary_organization_id) redirect("/onboarding");

  return (
    <main className="min-h-screen px-5 py-7 sm:px-8 lg:px-10">
      <div className="mx-auto max-w-7xl">
        <header className="mb-8 flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="eyebrow mb-2">MARKET SIGNALS & OPPORTUNITY DISCOVERY</div>
            <h1 className="text-3xl font-semibold tracking-tight text-white">Market intelligence</h1>
            <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-400">Turn market changes into evidence-led opportunities, competitor questions, and practical next actions.</p>
          </div>
          <div className="flex items-center gap-2 rounded-lg border border-amber-300/20 bg-amber-300/[0.07] px-3 py-2 text-[10px] font-medium text-amber-200">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-300" /> ILLUSTRATIVE DEMO DATA
          </div>
        </header>

        <MarketSignalSearch />
        <MarketWatchlist />
        <MarketSignalMonitor />
        <BusinessActionPlanner />
        <OpportunityThreatEngine />
        <RevenueOutcomesTracker />

        <section className="surface mb-5 rounded-2xl p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-cyan-300/15 bg-cyan-300/[0.08] text-cyan-200"><Radar size={21}/></div>
              <div><h2 className="text-sm font-semibold text-white">Opportunity radar</h2><p className="mt-1 text-[11px] text-slate-500">A sample view of how sector signals can be prioritized.</p></div>
            </div>
            <div className="flex flex-wrap gap-2">
              <span className="rounded-lg border border-white/[0.08] px-3 py-2 text-[10px] text-slate-400">Coverage: 4 sectors</span>
              <span className="rounded-lg border border-white/[0.08] px-3 py-2 text-[10px] text-slate-400">Refresh: on-demand search</span>
            </div>
          </div>
          <div className="mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            {[
              { label: "Signals in sample", value: "04", note: "Illustrative records", icon: Activity },
              { label: "High-impact signals", value: "03", note: "Sample classification", icon: TrendingUp },
              { label: "Opportunity concepts", value: "03", note: "Not validated demand", icon: Target },
              { label: "Live discovery sources", value: "01", note: "GDELT on-demand search", icon: Globe2 }
            ].map((item) => { const Icon = item.icon; return <div key={item.label} className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-4"><div className="flex items-center justify-between text-[11px] text-slate-400"><span>{item.label}</span><Icon size={15} className="text-cyan-200"/></div><div className="mt-3 text-2xl font-semibold text-white">{item.value}</div><div className="mt-1 text-[10px] text-slate-600">{item.note}</div></div>; })}
          </div>
        </section>

        <div className="grid gap-5 xl:grid-cols-[1.35fr_1fr]">
          <section className="surface rounded-2xl p-5 sm:p-6">
            <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
              <div><h2 className="text-sm font-semibold text-white">Emerging signals</h2><p className="mt-1 text-[10px] text-slate-500">Each signal needs a source, date, and evidence before it becomes actionable.</p></div>
              <span className="rounded-md bg-cyan-300/[0.08] px-2 py-1 text-[9px] font-semibold text-cyan-200">SAMPLE FEED</span>
            </div>
            <div className="space-y-3">
              {signals.map((signal) => (
                <article key={signal.id} className="rounded-xl border border-white/[0.07] bg-white/[0.018] p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-[9px] font-semibold uppercase tracking-wider text-cyan-200">{signal.sector} · {signal.id}</span><span className="text-[9px] text-slate-500">{signal.horizon}</span></div>
                  <h3 className="mt-2 text-xs font-semibold text-slate-100">{signal.title}</h3>
                  <p className="mt-1.5 text-[10px] leading-5 text-slate-400">{signal.detail}</p>
                  <div className="mt-3 flex flex-wrap items-center gap-2 text-[9px]"><span className="rounded-md border border-white/[0.08] px-2 py-1 text-slate-400">Impact: {signal.impact}</span><span className="rounded-md border border-white/[0.08] px-2 py-1 text-slate-400">Confidence: {signal.confidence}</span><span className="ml-auto flex items-center gap-1 font-semibold text-emerald-200"><Sparkles size={11}/> Priority {signal.score}/100</span></div>
                </article>
              ))}
            </div>
          </section>

          <section className="surface rounded-2xl p-5 sm:p-6">
            <div className="mb-5 flex items-center justify-between"><div><h2 className="text-sm font-semibold text-white">Opportunity shortlist</h2><p className="mt-1 text-[10px] text-slate-500">Concepts to validate with real buyers.</p></div><Compass size={17} className="text-emerald-200"/></div>
            <div className="space-y-3">
              {opportunities.map((item) => (
                <article key={item.title} className="rounded-xl border border-white/[0.07] p-4">
                  <div className="flex items-center justify-between gap-2"><span className="text-[9px] uppercase tracking-wider text-slate-500">{item.market}</span><span className="text-[10px] font-semibold text-emerald-200">{item.score}/100</span></div>
                  <h3 className="mt-2 text-xs font-semibold text-slate-100">{item.title}</h3>
                  <div className="mt-3 space-y-2 text-[10px]"><div><span className="text-slate-600">Buyer </span><span className="text-slate-300">{item.buyer}</span></div><div><span className="text-slate-600">Pain </span><span className="text-slate-300">{item.problem}</span></div><div><span className="text-slate-600">Initial wedge </span><span className="text-slate-300">{item.wedge}</span></div></div>
                  <div className="mt-3 flex items-center justify-between border-t border-white/[0.06] pt-3"><span className="text-[9px] text-slate-500">Fit hypothesis: {item.fit}</span><span className="flex items-center gap-1 text-[9px] text-cyan-200">Validate demand <ArrowUpRight size={11}/></span></div>
                </article>
              ))}
            </div>
          </section>
        </div>

        <section className="surface mt-5 rounded-2xl p-5 sm:p-6">
          <div className="flex items-start gap-3"><div className="flex h-9 w-9 items-center justify-center rounded-lg bg-emerald-300/[0.08] text-emerald-200"><ShieldCheck size={17}/></div><div><h2 className="text-sm font-semibold text-white">Evidence and trust controls</h2><p className="mt-1 text-[10px] leading-5 text-slate-500">Before enabling live monitoring, every signal must carry its source URL, publisher, publication date, retrieval time, geography, sector tags, and confidence rationale. AI summaries must link back to evidence; low-confidence items stay in review.</p></div></div>
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <div className="rounded-lg border border-white/[0.06] p-3"><CheckCircle2 size={14} className="text-emerald-200"/><div className="mt-2 text-[10px] font-medium text-slate-200">Source provenance</div><p className="mt-1 text-[9px] leading-4 text-slate-500">Keep a traceable origin for every claim.</p></div>
            <div className="rounded-lg border border-white/[0.06] p-3"><Search size={14} className="text-cyan-200"/><div className="mt-2 text-[10px] font-medium text-slate-200">Human validation</div><p className="mt-1 text-[9px] leading-4 text-slate-500">Confirm demand through buyer interviews.</p></div>
            <div className="rounded-lg border border-white/[0.06] p-3"><BarChart3 size={14} className="text-violet-200"/><div className="mt-2 text-[10px] font-medium text-slate-200">Measurable outcomes</div><p className="mt-1 text-[9px] leading-4 text-slate-500">Track activation, conversion, and revenue.</p></div>
          </div>
          <div className="mt-5 flex flex-wrap gap-2"><Link href="/integrations" className="rounded-lg bg-emerald-300 px-4 py-2.5 text-[10px] font-semibold text-[#071411]">Explore data integrations <ArrowUpRight size={12} className="ml-1 inline"/></Link><Link href="/automations" className="rounded-lg border border-white/10 px-4 py-2.5 text-[10px] text-slate-300">View automations</Link></div>
        </section>
        <p className="mt-5 text-[9px] leading-5 text-slate-600">This page currently contains illustrative sample data, not live market monitoring or validated investment, clinical, or commercial advice.</p>
      </div>
    </main>
  );
}
