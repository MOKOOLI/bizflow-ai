"use client";

import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { BookmarkPlus, LoaderCircle, Plus, RefreshCw, X } from "lucide-react";

type WatchlistItem = {
  id: string;
  term: string;
  active: boolean;
  created_at: string;
  updated_at: string;
};

export default function MarketWatchlist() {
  const [items, setItems] = useState<WatchlistItem[]>([]);
  const [term, setTerm] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const loadItems = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/market-intelligence/watchlists", {
        headers: { Accept: "application/json" },
        cache: "no-store"
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Unable to load watchlist.");
      setItems(Array.isArray(payload.items) ? payload.items : []);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to load watchlist.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  async function addItem(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = term.trim();
    if (value.length < 3) {
      setError("Enter at least 3 characters.");
      return;
    }
    setSaving(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch("/api/market-intelligence/watchlists", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ term: value })
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Unable to save this item.");
      setTerm("");
      setNotice("Added to your workspace watchlist.");
      await loadItems();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to save this item.");
    } finally {
      setSaving(false);
    }
  }

  async function removeItem(id: string) {
    setRemoving(id);
    setError("");
    setNotice("");
    try {
      const response = await fetch(`/api/market-intelligence/watchlists?id=${encodeURIComponent(id)}`, {
        method: "DELETE",
        headers: { Accept: "application/json" }
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Unable to remove this item.");
      setItems((current) => current.filter((item) => item.id !== id));
      setNotice("Removed from your watchlist.");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to remove this item.");
    } finally {
      setRemoving(null);
    }
  }

  return (
    <section className="surface mb-5 rounded-2xl p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-cyan-300/15 bg-cyan-300/[0.08] text-cyan-200">
            <BookmarkPlus size={19} />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-white">Workspace watchlist</h2>
            <p className="mt-1 text-[10px] leading-5 text-slate-500">Save competitors, companies, products, and market topics to monitor.</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void loadItems()}
          disabled={loading}
          aria-label="Refresh watchlist"
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-2 text-[10px] text-slate-400 transition hover:border-cyan-300/30 hover:text-cyan-100 disabled:opacity-50"
        >
          <RefreshCw size={12} className={loading ? "animate-spin" : ""} /> Refresh
        </button>
      </div>

      <form onSubmit={addItem} className="mt-5 flex flex-col gap-2 sm:flex-row">
        <label className="min-w-0 flex-1">
          <span className="sr-only">Company or topic to watch</span>
          <input
            value={term}
            onChange={(event) => setTerm(event.target.value)}
            maxLength={120}
            placeholder="e.g. Shopify, Novo Nordisk, AI in retail"
            className="w-full rounded-lg border border-white/10 bg-[#07111b] px-3 py-3 text-xs text-slate-100 outline-none transition placeholder:text-slate-600 focus:border-cyan-300/40"
          />
        </label>
        <button
          type="submit"
          disabled={saving || term.trim().length < 3}
          className="inline-flex items-center justify-center gap-2 rounded-lg border border-cyan-300/20 bg-cyan-300/[0.10] px-4 py-3 text-xs font-semibold text-cyan-100 transition hover:bg-cyan-300/[0.16] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {saving ? <LoaderCircle size={14} className="animate-spin" /> : <Plus size={14} />}
          Add to watchlist
        </button>
      </form>

      {error && <p role="alert" className="mt-3 rounded-lg border border-rose-300/15 bg-rose-300/[0.06] px-3 py-2.5 text-[10px] text-rose-200">{error}</p>}
      {notice && <p role="status" className="mt-3 text-[10px] text-emerald-200">{notice}</p>}

      <div className="mt-4">
        {loading ? (
          <div className="flex items-center gap-2 py-3 text-[10px] text-slate-500"><LoaderCircle size={13} className="animate-spin" /> Loading saved topics…</div>
        ) : items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/10 bg-white/[0.015] px-4 py-5 text-center">
            <p className="text-xs text-slate-300">Your watchlist is empty</p>
            <p className="mt-1 text-[10px] text-slate-600">Add a company or topic above to start building your monitoring list.</p>
          </div>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {items.map((item) => (
              <li key={item.id} className="inline-flex max-w-full items-center gap-2 rounded-lg border border-white/[0.09] bg-white/[0.025] py-2 pl-3 pr-2">
                <span className="max-w-[220px] truncate text-[11px] text-slate-200">{item.term}</span>
                <button
                  type="button"
                  onClick={() => void removeItem(item.id)}
                  disabled={removing === item.id}
                  aria-label={`Remove ${item.term} from watchlist`}
                  className="rounded p-1 text-slate-500 transition hover:bg-rose-300/10 hover:text-rose-200 disabled:opacity-50"
                >
                  {removing === item.id ? <LoaderCircle size={12} className="animate-spin" /> : <X size={12} />}
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-3 text-[9px] text-slate-600">Saved to this workspace. Automatic scheduled monitoring and alerts are the next milestone.</p>
      </div>
    </section>
  );
}
