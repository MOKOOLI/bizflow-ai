"use client";

import { useCallback, useEffect, useState } from "react";
import { Activity, ExternalLink, LoaderCircle, RefreshCw, ShieldAlert, TrendingUp, Eye, XCircle, CheckCircle2 } from "lucide-react";

type ReviewStatus = "new" | "watching" | "dismissed" | "actioned";
type Signal = {
  id: string;
  matched_term: string;
  title: string;
  canonical_url: string;
  publisher: string;
  source: string;
  language: string | null;
  source_country: string | null;
  first_seen_at: string;
  last_seen_at: string;
  relevance_score: number;
  impact: "low" | "medium" | "high";
  scoring_reasons: string[];
  review_status: ReviewStatus;
  reviewed_at: string | null;
  review_note: string | null;
};

type RefreshResult = {
  termsChecked: number;
  articlesDiscovered: number;
  signalsUpserted: number;
  duplicateUrlsCollapsed: number;
  failures: { term: string; error: string }[];
};

function formatDate(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Recently observed" : date.toLocaleString();
}

const impactStyles = {
  high: "border-rose-300/20 bg-rose-300/[0.07] text-rose-200",
  medium: "border-amber-300/20 bg-amber-300/[0.07] text-amber-200",
  low: "border-slate-300/10 bg-white/[0.04] text-slate-400"
};
const reviewLabels: Record<ReviewStatus, string> = {
  new: "Needs review",
  watching: "Watching",
  dismissed: "Dismissed",
  actioned: "Actioned"
};

export default function MarketSignalMonitor() {
  const [items, setItems] = useState<Signal[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [result, setResult] = useState<RefreshResult | null>(null);

  const loadSignals = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/market-intelligence/signals", {
        headers: { Accept: "application/json" },
        cache: "no-store"
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Unable to load saved signals.");
      setItems(Array.isArray(payload.items) ? payload.items : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load saved signals.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSignals();
  }, [loadSignals]);

  async function refreshSignals() {
    setRefreshing(true);
    setError("");
    setNotice("");
    setResult(null);
    try {
      const response = await fetch("/api/market-intelligence/signals", {
        method: "POST",
        headers: { Accept: "application/json" }
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Unable to refresh market signals.");
      setResult(payload as RefreshResult);
      setNotice("Watchlist monitoring completed. Saved signals have been updated.");
      await loadSignals();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to refresh market signals.");
    } finally {
      setRefreshing(false);
    }
  }

  async function updateReview(item: Signal, status: ReviewStatus) {
    setUpdatingId(item.id);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/market-intelligence/signals/${item.id}`, {
        method: "PATCH",
        headers: { Accept: "application/json", "Content-Type": "application/json" },
        body: JSON.stringify({ status, note: item.review_note ?? null })
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Unable to update signal review.");
      setItems((current) => current.map((signal) =>
        signal.id === item.id ? { ...signal, review_status: status, reviewed_at: payload.item.reviewed_at } : signal
      ));
      setNotice(`Signal marked as ${reviewLabels[status].toLowerCase()}.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to update signal review.");
    } finally {
      setUpdatingId(null);
    }
  }

  return (
    <section className="surface mb-5 rounded-2xl p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-300/15 bg-emerald-300/[0.08] text-emerald-200">
            <Activity size={19} />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-white">Saved market signals</h2>
            <p className="mt-1 max-w-xl text-[10px] leading-5 text-slate-500">Review source-linked headlines, track decisions, and keep a human in control of every next step.</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void refreshSignals()}
          disabled={refreshing}
          className="inline-flex items-center justify-center gap-2 rounded-lg border border-emerald-300/20 bg-emerald-300/[0.09] px-3.5 py-2.5 text-[10px] font-semibold text-emerald-100 transition hover:bg-emerald-300/[0.15] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {refreshing ? <LoaderCircle size={13} className="animate-spin" /> : <RefreshCw size={13} />}
          {refreshing ? "Checking sources…" : "Refresh watchlist"}
        </button>
      </div>

      {error && <p role="alert" className="mt-4 rounded-lg border border-rose-300/15 bg-rose-300/[0.06] px-3 py-2.5 text-[10px] text-rose-200">{error}</p>}
      {notice && <p role="status" className="mt-4 text-[10px] text-emerald-200">{notice}</p>}

      {result && (
        <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[
            ["Topics checked", result.termsChecked],
            ["Articles found", result.articlesDiscovered],
            ["Signals saved / updated", result.signalsUpserted],
            ["Duplicate URLs collapsed", result.duplicateUrlsCollapsed]
          ].map(([label, value]) => (
            <div key={label} className="rounded-lg border border-white/[0.07] bg-white/[0.02] p-3">
              <div className="text-lg font-semibold tabular-nums text-white">{value}</div>
              <div className="mt-1 text-[9px] text-slate-500">{label}</div>
            </div>
          ))}
        </div>
      )}

      {result?.failures?.length ? (
        <div className="mt-3 flex items-start gap-2 rounded-lg border border-amber-300/15 bg-amber-300/[0.05] p-3 text-[10px] text-amber-100">
          <ShieldAlert size={13} className="mt-0.5 shrink-0" />
          <div>{result.failures.map((failure) => `${failure.term}: ${failure.error}`).join(" · ")}</div>
        </div>
      ) : null}

      <div className="mt-5">
        {loading ? (
          <div className="flex items-center gap-2 py-6 text-[10px] text-slate-500"><LoaderCircle size={13} className="animate-spin" /> Loading saved signals…</div>
        ) : items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/10 bg-white/[0.015] px-4 py-7 text-center">
            <TrendingUp size={20} className="mx-auto text-slate-600" />
            <p className="mt-2 text-xs text-slate-300">No saved signals yet</p>
            <p className="mt-1 text-[10px] text-slate-600">Add companies or topics to your watchlist, then refresh to collect source-backed headlines.</p>
          </div>
        ) : (
          <div className="space-y-3">
            {items.map((item) => (
              <article key={item.id} className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className={`rounded-md border px-2 py-1 text-[9px] font-semibold uppercase ${impactStyles[item.impact]}`}>{item.impact} impact</span>
                    <span className="text-[9px] text-slate-500">Matched: {item.matched_term}</span>
                  </div>
                  <div className="flex items-center gap-1.5 text-[10px] text-cyan-100">
                    <span className="font-semibold tabular-nums">{item.relevance_score}</span>
                    <span className="text-slate-600">/ 100</span>
                  </div>
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <span className="rounded-md border border-white/10 bg-white/[0.04] px-2 py-1 text-[9px] text-slate-300">{reviewLabels[item.review_status ?? "new"]}</span>
                  {item.reviewed_at && <span className="text-[9px] text-slate-600">Reviewed {formatDate(item.reviewed_at)}</span>}
                </div>
                <h3 className="mt-3 text-xs font-semibold leading-5 text-slate-100">{item.title}</h3>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[9px] text-slate-500">
                  <span>{item.publisher}</span>
                  <span>{item.source}</span>
                  {item.language && <span>{item.language}</span>}
                  {item.source_country && <span>{item.source_country}</span>}
                  <span>Observed {formatDate(item.last_seen_at)}</span>
                </div>
                {Array.isArray(item.scoring_reasons) && item.scoring_reasons.length > 0 && (
                  <p className="mt-2 text-[9px] leading-4 text-slate-500">Why ranked: {item.scoring_reasons.join(" · ")}</p>
                )}
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <a href={item.canonical_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-[10px] font-medium text-cyan-200 transition hover:text-cyan-100">
                    Open original source <ExternalLink size={11} />
                  </a>
                  <span className="hidden text-slate-700 sm:inline">·</span>
                  <button type="button" disabled={updatingId === item.id || item.review_status === "watching"} onClick={() => void updateReview(item, "watching")} className="inline-flex items-center gap-1 rounded-md border border-cyan-300/15 px-2 py-1.5 text-[9px] text-cyan-100 hover:bg-cyan-300/[0.07] disabled:opacity-40">
                    {updatingId === item.id ? <LoaderCircle size={11} className="animate-spin" /> : <Eye size={11} />} Watching
                  </button>
                  <button type="button" disabled={updatingId === item.id || item.review_status === "dismissed"} onClick={() => void updateReview(item, "dismissed")} className="inline-flex items-center gap-1 rounded-md border border-slate-300/10 px-2 py-1.5 text-[9px] text-slate-300 hover:bg-white/[0.05] disabled:opacity-40">
                    <XCircle size={11} /> Dismiss
                  </button>
                  <button type="button" disabled={updatingId === item.id || item.review_status === "actioned"} onClick={() => void updateReview(item, "actioned")} className="inline-flex items-center gap-1 rounded-md border border-emerald-300/15 px-2 py-1.5 text-[9px] text-emerald-100 hover:bg-emerald-300/[0.07] disabled:opacity-40">
                    <CheckCircle2 size={11} /> Actioned
                  </button>
                </div>
                {item.review_note && <p className="mt-2 text-[9px] text-slate-500">Review note: {item.review_note}</p>}
              </article>
            ))}
          </div>
        )}
      </div>

      <p className="mt-4 text-[9px] leading-4 text-slate-600">Scores are headline triage aids, not verified facts or forecasts. Review original sources before decisions. Review statuses record human decisions only; no outreach, discounts, refunds, or external actions are executed.</p>
    </section>
  );
}
