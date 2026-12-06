"use client";

import { useEffect, useState } from "react";
import { Activity, AlertCircle, CheckCircle2, Clock3, RefreshCw, ShieldCheck } from "lucide-react";

type HealthItem = {
  id: string;
  display_name: string;
  provider: string;
  status: string;
  last_event_at: string | null;
  created_at: string;
  event_count: string;
  latest_event_type: string | null;
  latest_event_at: string | null;
  invalid_signature_count: string;
  duplicate_delivery_count: string;
  last_invalid_signature_at: string | null;
  last_duplicate_delivery_at: string | null;
};

function formatDate(value: string | null) {
  if (!value) return "No verified event received";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Timestamp unavailable" : date.toLocaleString();
}

export function IntegrationHealth() {
  const [items, setItems] = useState<HealthItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function load() {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/integrations/health", { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not load integration health.");
      setItems(Array.isArray(result.items) ? result.items : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load integration health.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void load(); }, []);

  const active = items.filter(item => item.status === "active").length;
  const waiting = items.filter(item => item.status === "pending").length;
  const totalEvents = items.reduce((sum, item) => sum + Number(item.event_count || 0), 0);
  const invalidSignatures = items.reduce((sum, item) => sum + Number(item.invalid_signature_count || 0), 0);
  const duplicateDeliveries = items.reduce((sum, item) => sum + Number(item.duplicate_delivery_count || 0), 0);

  return (
    <section className="surface mt-5 rounded-2xl p-5 sm:p-6">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="mb-2 flex items-center gap-2 text-[10px] font-semibold tracking-[0.18em] text-emerald-300"><Activity size={13}/> INTEGRATION OBSERVABILITY</div>
          <h2 className="text-base font-semibold text-white">Integration health</h2>
          <p className="mt-1 text-[11px] leading-5 text-slate-500">Live read-only view of verified connections and events recorded in your workspace.</p>
        </div>
        <button type="button" onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-[10px] text-slate-300 hover:border-emerald-300/30 hover:text-white disabled:opacity-50"><RefreshCw size={12} className={loading ? "animate-spin" : ""}/>Refresh</button>
      </div>

      <div className="mb-4 grid gap-3 sm:grid-cols-3">
        <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-4"><div className="text-[10px] text-slate-500">Active connections</div><div className="mt-2 text-2xl font-semibold text-emerald-200">{loading ? "—" : active}</div></div>
        <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-4"><div className="text-[10px] text-slate-500">Awaiting first event</div><div className="mt-2 text-2xl font-semibold text-amber-200">{loading ? "—" : waiting}</div></div>
        <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-4"><div className="text-[10px] text-slate-500">Recorded events</div><div className="mt-2 text-2xl font-semibold text-white">{loading ? "—" : totalEvents.toLocaleString()}</div></div>
      </div>

      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-4"><div className="text-[10px] text-slate-500">Invalid signature attempts</div><div className="mt-2 text-xl font-semibold text-rose-200">{loading ? "—" : invalidSignatures.toLocaleString()}</div><div className="mt-1 text-[10px] text-slate-600">Aggregate rejected signature count; no payload or IP stored.</div></div>
        <div className="rounded-xl border border-white/[0.07] bg-white/[0.025] p-4"><div className="text-[10px] text-slate-500">Duplicate deliveries</div><div className="mt-2 text-xl font-semibold text-amber-200">{loading ? "—" : duplicateDeliveries.toLocaleString()}</div><div className="mt-1 text-[10px] text-slate-600">Valid signed deliveries already present in the event ledger.</div></div>
      </div>

      {error ? <div role="alert" className="flex items-center gap-2 rounded-xl border border-rose-300/20 bg-rose-300/[0.05] p-4 text-xs text-rose-200"><AlertCircle size={15}/>{error}</div>
        : loading ? <div className="py-8 text-center text-xs text-slate-500">Loading verified connection data…</div>
        : items.length === 0 ? <div className="rounded-xl border border-dashed border-white/10 px-4 py-8 text-center text-xs text-slate-500">No connections yet. Create a signed webhook endpoint to start monitoring.</div>
        : <div className="divide-y divide-white/[0.06]">{items.map(item => <div key={item.id} className="flex flex-wrap items-center gap-3 py-4 first:pt-1 last:pb-1">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-white/[0.04] text-slate-300"><ShieldCheck size={16}/></div>
          <div className="min-w-0 flex-1"><div className="text-xs font-medium text-slate-100">{item.display_name}</div><div className="mt-1 text-[10px] text-slate-500">{item.provider.replaceAll("_", " ")} · {Number(item.event_count).toLocaleString()} recorded events</div></div>
          <span className={item.status === "active" ? "inline-flex items-center gap-1 rounded-full border border-emerald-300/20 bg-emerald-300/[0.06] px-2.5 py-1 text-[10px] text-emerald-200" : "inline-flex items-center gap-1 rounded-full border border-amber-300/20 bg-amber-300/[0.06] px-2.5 py-1 text-[10px] text-amber-200"}>{item.status === "active" ? <CheckCircle2 size={11}/> : <Clock3 size={11}/>}{item.status}</span>
          <div className="w-full pl-12 text-[10px] text-slate-500 sm:w-auto sm:pl-0 sm:text-right"><div>Last verified event: {formatDate(item.latest_event_at || item.last_event_at)}</div><div className="mt-1 text-slate-600">Latest type: {item.latest_event_type || "—"}</div></div>
        </div>)}</div>}
      <p className="mt-4 border-t border-white/[0.06] pt-3 text-[10px] leading-5 text-slate-600">Counts are aggregated per connection. Invalid signatures are counted without storing payloads, signature values, or IP addresses. Duplicate deliveries count only requests with a valid signature that matched an existing event key.</p>
    </section>
  );
}
