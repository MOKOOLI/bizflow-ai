"use client";

import { useCallback, useEffect, useState } from "react";
import { ClipboardCheck, LoaderCircle, RefreshCw, ShieldCheck, ExternalLink } from "lucide-react";

type Candidate = {
  signalId: string; title: string; matchedTerm: string; sourceUrl: string;
  kind: "opportunity" | "threat"; priorityScore: number; reasons: string[];
};
type Plan = {
  id: string; signal_id: string; title: string; recommended_action: string;
  rationale: string; impact_hypothesis: string | null; status: "proposed" | "approved" | "rejected" | "completed";
  signal_title: string; canonical_url: string; publisher: string; created_at: string;
  reviewed_at: string | null; review_note: string | null;
};
type Payload = { items: Candidate[] };

const statusText = { proposed: "Awaiting review", approved: "Approved", rejected: "Rejected", completed: "Completed" };

export default function BusinessActionPlanner() {
  const [candidates, setCandidates] = useState<Candidate[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const [candidateResponse, planResponse] = await Promise.all([
        fetch("/api/market-intelligence/opportunities", { cache: "no-store" }),
        fetch("/api/market-intelligence/action-plans", { cache: "no-store" })
      ]);
      const [candidateData, planData] = await Promise.all([candidateResponse.json(), planResponse.json()]);
      if (!candidateResponse.ok) throw new Error(candidateData.error || "Could not load opportunities.");
      if (!planResponse.ok) throw new Error(planData.error || "Could not load action plans.");
      setCandidates((candidateData as Payload).items ?? []);
      setPlans(planData.items ?? []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load planner.");
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function createPlan(candidate: Candidate) {
    setBusy(candidate.signalId); setError(""); setNotice("");
    const isThreat = candidate.kind === "threat";
    const body = {
      signalId: candidate.signalId,
      title: isThreat ? `Assess risk: ${candidate.title}`.slice(0, 180) : `Validate opportunity: ${candidate.title}`.slice(0, 180),
      recommendedAction: isThreat
        ? "Assign an owner to verify the source, assess exposure across affected products or operations, and prepare mitigation options for leadership review."
        : "Validate customer demand and competitor context, estimate delivery effort, and prepare a small measurable pilot proposal for leadership review.",
      rationale: `This ${candidate.kind} candidate was identified from a source-linked headline and marked Watching by a workspace member. Classification reasons: ${candidate.reasons.join(", ")}.`,
      impactHypothesis: isThreat
        ? "Potential reduction in operational, financial, or reputational exposure; impact is unverified."
        : "Potential revenue, retention, or market-position improvement; impact is unverified."
    };
    try {
      const response = await fetch("/api/market-intelligence/action-plans", {
        method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(body)
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not create plan.");
      setNotice("Draft action plan created. It requires human review.");
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not create plan."); }
    finally { setBusy(null); }
  }

  async function reviewPlan(plan: Plan, status: "approved" | "rejected" | "completed") {
    setBusy(plan.id); setError(""); setNotice("");
    try {
      const response = await fetch("/api/market-intelligence/action-plans", {
        method: "PATCH", headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ id: plan.id, status })
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not update plan.");
      setNotice(`Plan marked as ${statusText[status].toLowerCase()}.`);
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not update plan."); }
    finally { setBusy(null); }
  }

  const plannedSignalIds = new Set(plans.map((plan) => plan.signal_id));

  return (
    <section className="surface mb-5 rounded-2xl p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-300/15 bg-cyan-300/[0.08] text-cyan-200"><ClipboardCheck size={19}/></div>
          <div><h2 className="text-sm font-semibold text-white">Business action planner</h2>
            <p className="mt-1 max-w-xl text-[10px] leading-5 text-slate-500">Turn reviewed market candidates into draft next steps. Every plan stays pending until a workspace member approves it.</p></div>
        </div>
        <button type="button" onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-[10px] text-slate-300 hover:bg-white/[0.04] disabled:opacity-50">
          {loading ? <LoaderCircle size={12} className="animate-spin"/> : <RefreshCw size={12}/>} Refresh
        </button>
      </div>
      {error && <p role="alert" className="mt-4 rounded-lg border border-rose-300/15 bg-rose-300/[0.06] p-3 text-[10px] text-rose-200">{error}</p>}
      {notice && <p role="status" className="mt-3 text-[10px] text-emerald-200">{notice}</p>}
      {loading ? <div className="py-5 text-[10px] text-slate-500"><LoaderCircle size={13} className="mr-2 inline animate-spin"/>Loading action plans…</div> : <>
        <div className="mt-5 grid gap-3 lg:grid-cols-2">
          {candidates.filter((candidate) => !plannedSignalIds.has(candidate.signalId)).map((candidate) => (
            <article key={candidate.signalId} className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-4">
              <div className="flex items-center justify-between gap-2"><span className="text-[9px] uppercase tracking-wide text-cyan-200">{candidate.kind} candidate</span><span className="text-[10px] text-slate-400">Priority {candidate.priorityScore}/100</span></div>
              <h3 className="mt-2 text-xs font-semibold leading-5 text-white">{candidate.title}</h3>
              <p className="mt-1 text-[9px] text-slate-500">Matched: {candidate.matchedTerm} · {candidate.reasons.join(" · ")}</p>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <a href={candidate.sourceUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[9px] text-cyan-200">Source evidence <ExternalLink size={10}/></a>
                <button type="button" disabled={busy === candidate.signalId} onClick={() => void createPlan(candidate)} className="rounded-lg border border-cyan-300/20 bg-cyan-300/[0.08] px-3 py-2 text-[9px] font-semibold text-cyan-100 disabled:opacity-50">{busy === candidate.signalId ? "Creating…" : "Draft action plan"}</button>
              </div>
            </article>
          ))}
        </div>
        {candidates.length === 0 && <p className="mt-4 rounded-xl border border-dashed border-white/10 p-5 text-center text-[10px] text-slate-500">No reviewed opportunity or threat candidates are available yet.</p>}
        <div className="mt-6">
          <h3 className="text-xs font-semibold text-white">Workspace action plans <span className="ml-1 text-slate-500">({plans.length})</span></h3>
          {plans.length === 0 ? <p className="mt-3 text-[10px] text-slate-500">Drafts created from reviewed signals will appear here.</p> : <div className="mt-3 space-y-3">
            {plans.map((plan) => <article key={plan.id} className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="text-xs font-semibold text-slate-100">{plan.title}</h4><span className="rounded-md border border-white/10 px-2 py-1 text-[9px] text-slate-300">{statusText[plan.status]}</span></div>
              <p className="mt-2 text-[10px] leading-5 text-slate-300">{plan.recommended_action}</p>
              <p className="mt-2 text-[9px] leading-4 text-slate-500">Why: {plan.rationale}</p>
              {plan.impact_hypothesis && <p className="mt-1 text-[9px] text-slate-500">Impact hypothesis: {plan.impact_hypothesis}</p>}
              <a href={plan.canonical_url} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex items-center gap-1 text-[9px] text-cyan-200">Original evidence <ExternalLink size={10}/></a>
              {plan.status === "proposed" && <div className="mt-3 flex flex-wrap gap-2">
                <button type="button" disabled={busy === plan.id} onClick={() => void reviewPlan(plan, "approved")} className="inline-flex items-center gap-1 rounded-md border border-emerald-300/15 px-2.5 py-1.5 text-[9px] text-emerald-100 disabled:opacity-40"><ShieldCheck size={11}/> Approve</button>
                <button type="button" disabled={busy === plan.id} onClick={() => void reviewPlan(plan, "rejected")} className="rounded-md border border-rose-300/15 px-2.5 py-1.5 text-[9px] text-rose-200 disabled:opacity-40">Reject</button>
              </div>}
              {plan.status === "approved" && <button type="button" disabled={busy === plan.id} onClick={() => void reviewPlan(plan, "completed")} className="mt-3 rounded-md border border-cyan-300/15 px-2.5 py-1.5 text-[9px] text-cyan-100 disabled:opacity-40">Mark completed</button>}
            </article>)}
          </div>}
        </div>
      </>}
      <p className="mt-4 flex items-start gap-2 text-[9px] leading-4 text-slate-600"><ShieldCheck size={12} className="mt-0.5 shrink-0"/>Approval records a human decision only. The system does not contact customers, change prices, issue refunds, or execute external actions.</p>
    </section>
  );
}
