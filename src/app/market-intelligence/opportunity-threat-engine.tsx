"use client";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, ArrowUpRight, LoaderCircle, Radar, RefreshCw, TrendingUp } from "lucide-react";

type Candidate = {
  signalId: string;
  title: string;
  matchedTerm: string;
  sourceUrl: string;
  publisher: string;
  source: string;
  baseRelevance: number;
  impact: "low" | "medium" | "high";
  reviewedAt: string | null;
  kind: "opportunity" | "threat";
  priorityScore: number;
  reasons: string[];
};
type Payload = {
  items: Candidate[];
  counts: { opportunities: number; threats: number; reviewedSignals: number };
  methodology: string;
};

export default function OpportunityThreatEngine() {
  const [data, setData] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/market-intelligence/opportunities", {
        headers: { Accept: "application/json" },
        cache: "no-store"
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Unable to load candidates.");
      setData(payload as Payload);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load candidates.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  return (
    <section className="surface mb-5 rounded-2xl p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-300/15 bg-cyan-300/[0.08] text-cyan-200"><Radar size={19}/></div>
          <div>
            <h2 className="text-sm font-semibold text-white">Opportunity & threat engine</h2>
            <p className="mt-1 max-w-xl text-[10px] leading-5 text-slate-500">Rule-based candidates derived only from signals a workspace member has marked as Watching.</p>
          </div>
        </div>
        <button type="button" onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-[10px] text-slate-300 hover:bg-white/[0.04] disabled:opacity-50">
          {loading ? <LoaderCircle size={12} className="animate-spin"/> : <RefreshCw size={12}/>} Refresh candidates
        </button>
      </div>

      {error && <p role="alert" className="mt-4 rounded-lg border border-rose-300/15 bg-rose-300/[0.06] p-3 text-[10px] text-rose-200">{error}</p>}

      {data && <>
        <div className="mt-5 grid grid-cols-3 gap-2">
          <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-3"><div className="text-xl font-semibold text-white tabular-nums">{data.counts.reviewedSignals}</div><div className="mt-1 text-[9px] text-slate-500">Watching signals</div></div>
          <div className="rounded-xl border border-emerald-300/10 bg-emerald-300/[0.035] p-3"><div className="text-xl font-semibold text-emerald-200 tabular-nums">{data.counts.opportunities}</div><div className="mt-1 text-[9px] text-slate-500">Opportunity candidates</div></div>
          <div className="rounded-xl border border-amber-300/10 bg-amber-300/[0.035] p-3"><div className="text-xl font-semibold text-amber-200 tabular-nums">{data.counts.threats}</div><div className="mt-1 text-[9px] text-slate-500">Threat candidates</div></div>
        </div>

        {data.items.length === 0 ? (
          <div className="mt-4 rounded-xl border border-dashed border-white/10 px-4 py-6 text-center">
            <TrendingUp size={18} className="mx-auto text-slate-600"/>
            <p className="mt-2 text-xs text-slate-300">No classified candidates yet</p>
            <p className="mt-1 text-[10px] text-slate-600">Mark a relevant signal as Watching, then refresh this panel.</p>
          </div>
        ) : (
          <div className="mt-4 grid gap-3 lg:grid-cols-2">
            {data.items.map((item) => (
              <article key={item.signalId} className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className={item.kind === "threat" ? "inline-flex items-center gap-1 rounded-md border border-amber-300/15 bg-amber-300/[0.06] px-2 py-1 text-[9px] text-amber-200" : "inline-flex items-center gap-1 rounded-md border border-emerald-300/15 bg-emerald-300/[0.06] px-2 py-1 text-[9px] text-emerald-200"}>
                    {item.kind === "threat" ? <AlertTriangle size={10}/> : <TrendingUp size={10}/>} {item.kind === "threat" ? "Threat candidate" : "Opportunity candidate"}
                  </span>
                  <span className="text-[10px] font-semibold text-white tabular-nums">Priority {item.priorityScore}/100</span>
                </div>
                <h3 className="mt-3 text-xs font-semibold leading-5 text-slate-100">{item.title}</h3>
                <p className="mt-1 text-[9px] text-slate-500">{item.publisher} · {item.source} · Matched: {item.matchedTerm}</p>
                <div className="mt-3 flex flex-wrap gap-1.5">{item.reasons.map((reason) => <span key={reason} className="rounded-md bg-white/[0.04] px-2 py-1 text-[9px] text-slate-400">{reason}</span>)}</div>
                <a href={item.sourceUrl} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex items-center gap-1 text-[10px] text-cyan-200 hover:text-cyan-100">Review source evidence <ArrowUpRight size={11}/></a>
              </article>
            ))}
          </div>
        )}
        <p className="mt-4 text-[9px] leading-4 text-slate-600">{data.methodology} These candidates are not verified opportunities, threats, forecasts, or business advice. Confirm source evidence and buyer context before acting.</p>
      </>}
    </section>
  );
}
