"use client";

import { useCallback, useEffect, useState } from "react";
import { BarChart3, LoaderCircle, RefreshCw, ShieldCheck } from "lucide-react";

type Plan = { id: string; title: string };
type Outcome = {
  id: string; action_plan_id: string; plan_title?: string; period_start: string; period_end: string;
  currency: string; revenue_amount: string; savings_amount: string; cost_amount: string;
  evidence_note: string | null; created_at: string;
};
type Total = { currency: string; revenue: string; savings: string; cost: string; measurements: number };
type Data = { items: Outcome[]; eligiblePlans: Plan[]; totals: Total[] };

const today = new Date().toISOString().slice(0, 10);
const monthStart = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), 1)).toISOString().slice(0, 10);
const money = (value: string, currency: string) => {
  const amount = Number(value);
  return new Intl.NumberFormat(undefined, { style: "currency", currency, maximumFractionDigits: 2 }).format(amount);
};

export default function RevenueOutcomesTracker() {
  const [data, setData] = useState<Data>({ items: [], eligiblePlans: [], totals: [] });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [planId, setPlanId] = useState("");
  const [start, setStart] = useState(monthStart);
  const [end, setEnd] = useState(today);
  const [currency, setCurrency] = useState("EUR");
  const [revenue, setRevenue] = useState("0");
  const [savings, setSavings] = useState("0");
  const [cost, setCost] = useState("0");
  const [note, setNote] = useState("");

  const load = useCallback(async () => {
    setLoading(true); setError("");
    try {
      const response = await fetch("/api/market-intelligence/revenue-outcomes", { cache: "no-store" });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not load revenue outcomes.");
      setData(result as Data);
      setPlanId((current) => current || result.eligiblePlans?.[0]?.id || "");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not load revenue outcomes.");
    } finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setSaving(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/market-intelligence/revenue-outcomes", {
        method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ actionPlanId: planId, periodStart: start, periodEnd: end, currency,
          revenueAmount: revenue, savingsAmount: savings, costAmount: cost, evidenceNote: note })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not save measurement.");
      setNotice("Measured outcome saved.");
      setRevenue("0"); setSavings("0"); setCost("0"); setNote("");
      await load();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save measurement.");
    } finally { setSaving(false); }
  }

  return (
    <section className="surface mb-5 rounded-2xl p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-300/15 bg-emerald-300/[0.08] text-emerald-200"><BarChart3 size={19}/></div>
          <div><h2 className="text-sm font-semibold text-white">Revenue intelligence & ROI tracker</h2>
            <p className="mt-1 max-w-xl text-[10px] leading-5 text-slate-500">Record measured revenue, savings, and delivery costs against completed action plans.</p></div>
        </div>
        <button type="button" onClick={() => void load()} disabled={loading} className="inline-flex items-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-[10px] text-slate-300 disabled:opacity-50">
          {loading ? <LoaderCircle size={12} className="animate-spin"/> : <RefreshCw size={12}/>} Refresh
        </button>
      </div>
      {error && <p role="alert" className="mt-4 rounded-lg border border-rose-300/15 bg-rose-300/[0.06] p-3 text-[10px] text-rose-200">{error}</p>}
      {notice && <p role="status" className="mt-3 text-[10px] text-emerald-200">{notice}</p>}
      {loading ? <p className="py-5 text-[10px] text-slate-500">Loading measured outcomes…</p> : <>
        <div className="mt-5 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {data.totals.map((total) => <article key={total.currency} className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-4">
            <div className="text-[9px] uppercase tracking-wider text-slate-500">Recorded totals · {total.currency}</div>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <div><div className="text-[9px] text-slate-500">Revenue</div><div className="mt-1 text-sm font-semibold text-emerald-200">{money(total.revenue, total.currency)}</div></div>
              <div><div className="text-[9px] text-slate-500">Savings</div><div className="mt-1 text-sm font-semibold text-cyan-200">{money(total.savings, total.currency)}</div></div>
              <div><div className="text-[9px] text-slate-500">Costs</div><div className="mt-1 text-sm font-semibold text-slate-200">{money(total.cost, total.currency)}</div></div>
              <div><div className="text-[9px] text-slate-500">Measurements</div><div className="mt-1 text-sm font-semibold text-white">{total.measurements}</div></div>
            </div>
          </article>)}
          {data.totals.length === 0 && <p className="rounded-xl border border-dashed border-white/10 p-4 text-[10px] text-slate-500">No outcome measurements recorded yet.</p>}
        </div>

        <form onSubmit={submit} className="mt-5 rounded-xl border border-white/[0.07] bg-white/[0.018] p-4">
          <h3 className="text-xs font-semibold text-white">Record a measured outcome</h3>
          <p className="mt-1 text-[9px] leading-4 text-slate-500">Only completed plans are eligible. Enter actual figures from your own records; the tracker does not estimate or verify them.</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            <label className="text-[9px] text-slate-400 sm:col-span-2 xl:col-span-3">Completed action plan
              <select required value={planId} onChange={(event) => setPlanId(event.target.value)} className="mt-1 w-full rounded-lg border border-white/10 bg-[#0b1420] px-3 py-2 text-[10px] text-white">
                <option value="">Select a completed plan</option>
                {data.eligiblePlans.map((plan) => <option key={plan.id} value={plan.id}>{plan.title}</option>)}
              </select>
            </label>
            <label className="text-[9px] text-slate-400">Period start<input required type="date" value={start} max={end} onChange={(event) => setStart(event.target.value)} className="mt-1 w-full rounded-lg border border-white/10 bg-[#0b1420] px-3 py-2 text-[10px] text-white"/></label>
            <label className="text-[9px] text-slate-400">Period end<input required type="date" value={end} min={start} onChange={(event) => setEnd(event.target.value)} className="mt-1 w-full rounded-lg border border-white/10 bg-[#0b1420] px-3 py-2 text-[10px] text-white"/></label>
            <label className="text-[9px] text-slate-400">Currency (ISO 4217)<input required minLength={3} maxLength={3} pattern="[A-Za-z]{3}" value={currency} onChange={(event) => setCurrency(event.target.value.toUpperCase())} className="mt-1 w-full rounded-lg border border-white/10 bg-[#0b1420] px-3 py-2 text-[10px] uppercase text-white"/></label>
            <label className="text-[9px] text-slate-400">Measured revenue<input required inputMode="decimal" pattern="(?:0|[1-9][0-9]*)(?:\.[0-9]{1,2})?" value={revenue} onChange={(event) => setRevenue(event.target.value)} className="mt-1 w-full rounded-lg border border-white/10 bg-[#0b1420] px-3 py-2 text-[10px] text-white"/></label>
            <label className="text-[9px] text-slate-400">Measured savings<input required inputMode="decimal" pattern="(?:0|[1-9][0-9]*)(?:\.[0-9]{1,2})?" value={savings} onChange={(event) => setSavings(event.target.value)} className="mt-1 w-full rounded-lg border border-white/10 bg-[#0b1420] px-3 py-2 text-[10px] text-white"/></label>
            <label className="text-[9px] text-slate-400">Delivery / operating costs<input required inputMode="decimal" pattern="(?:0|[1-9][0-9]*)(?:\.[0-9]{1,2})?" value={cost} onChange={(event) => setCost(event.target.value)} className="mt-1 w-full rounded-lg border border-white/10 bg-[#0b1420] px-3 py-2 text-[10px] text-white"/></label>
            <label className="text-[9px] text-slate-400 sm:col-span-2 xl:col-span-3">Evidence note (optional)<textarea maxLength={1200} rows={2} value={note} onChange={(event) => setNote(event.target.value)} placeholder="e.g. Source report, analytics export, invoice reference…" className="mt-1 w-full rounded-lg border border-white/10 bg-[#0b1420] px-3 py-2 text-[10px] text-white placeholder:text-slate-600"/></label>
          </div>
          <button type="submit" disabled={saving || !planId} className="mt-4 rounded-lg bg-emerald-300 px-4 py-2.5 text-[10px] font-semibold text-[#071411] disabled:opacity-50">{saving ? "Saving…" : "Save measured outcome"}</button>
        </form>

        <div className="mt-5">
          <h3 className="text-xs font-semibold text-white">Recent measurements <span className="ml-1 text-slate-500">({data.items.length})</span></h3>
          {data.items.length === 0 ? <p className="mt-3 text-[10px] text-slate-500">Saved measurements will appear here.</p> : <div className="mt-3 space-y-2">
            {data.items.map((item) => <article key={item.id} className="rounded-lg border border-white/[0.07] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-[10px] font-semibold text-slate-100">{item.plan_title}</span><span className="text-[9px] text-slate-500">{item.period_start} – {item.period_end}</span></div>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[9px]"><span className="text-emerald-200">Revenue {money(item.revenue_amount, item.currency)}</span><span className="text-cyan-200">Savings {money(item.savings_amount, item.currency)}</span><span className="text-slate-300">Costs {money(item.cost_amount, item.currency)}</span></div>
              {item.evidence_note && <p className="mt-2 text-[9px] leading-4 text-slate-500">{item.evidence_note}</p>}
            </article>)}
          </div>}
        </div>
      </>}
      <p className="mt-4 flex items-start gap-2 text-[9px] leading-4 text-slate-600"><ShieldCheck size={12} className="mt-0.5 shrink-0"/>Manual measurement only. No bank, accounting, payment, or analytics provider is connected. Totals remain separated by currency.</p>
    </section>
  );
}
