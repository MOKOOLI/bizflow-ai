"use client";

import { useState } from "react";
import type { FormEvent } from "react";
import { ExternalLink, LoaderCircle, Search, RadioTower } from "lucide-react";

type Article = {
  title: string;
  url: string;
  publisher: string;
  seenAt: string | null;
  language: string | null;
  sourceCountry: string | null;
  source: string;
};

type SearchResult = {
  query: string;
  source: string;
  retrievedAt: string;
  count: number;
  articles: Article[];
  disclaimer: string;
};

export default function MarketSignalSearch() {
  const [term, setTerm] = useState("healthcare AI automation");
  const [result, setResult] = useState<SearchResult | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  async function handleSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = term.trim();
    if (query.length < 3) {
      setError("Enter at least 3 characters to search.");
      setResult(null);
      return;
    }

    setLoading(true);
    setError("");
    setResult(null);
    try {
      const response = await fetch(
        `/api/market-intelligence/search?q=${encodeURIComponent(query)}`,
        { method: "GET", headers: { Accept: "application/json" }, cache: "no-store" }
      );
      const payload = await response.json();
      if (!response.ok) {
        throw new Error(typeof payload.error === "string" ? payload.error : "Market search is temporarily unavailable.");
      }
      setResult(payload as SearchResult);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Unable to retrieve market signals.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <section className="surface mb-5 rounded-2xl p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl border border-emerald-300/15 bg-emerald-300/[0.08] text-emerald-200">
            <RadioTower size={19} />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-white">Live market news discovery</h2>
            <p className="mt-1 text-[10px] leading-5 text-slate-500">Search public news coverage and open the original publisher source.</p>
          </div>
        </div>
        <span className="rounded-md border border-emerald-300/15 bg-emerald-300/[0.06] px-2.5 py-1.5 text-[9px] font-semibold text-emerald-200">GDELT · LIVE QUERY</span>
      </div>

      <form onSubmit={handleSearch} className="mt-5 flex flex-col gap-2 sm:flex-row">
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">Market search query</span>
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
          <input
            value={term}
            onChange={(event) => setTerm(event.target.value)}
            maxLength={160}
            placeholder="e.g. AI customer support, digital pharmacy, competitor name"
            className="w-full rounded-lg border border-white/10 bg-[#07111b] py-3 pl-9 pr-3 text-xs text-slate-100 outline-none transition placeholder:text-slate-600 focus:border-cyan-300/40"
          />
        </label>
        <button
          type="submit"
          disabled={loading}
          className="inline-flex items-center justify-center gap-2 rounded-lg bg-emerald-300 px-5 py-3 text-xs font-semibold text-[#071411] transition hover:bg-emerald-200 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {loading ? <LoaderCircle size={14} className="animate-spin" /> : <Search size={14} />}
          {loading ? "Searching…" : "Search live news"}
        </button>
      </form>

      {error && (
        <p role="alert" className="mt-4 rounded-lg border border-rose-300/15 bg-rose-300/[0.06] px-3 py-2.5 text-[11px] text-rose-200">
          {error}
        </p>
      )}

      {result && (
        <div className="mt-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[10px]">
            <span className="text-slate-300"><strong className="text-white">{result.count}</strong> results for “{result.query}”</span>
            <span className="text-slate-500">Retrieved {new Date(result.retrievedAt).toLocaleString()}</span>
          </div>
          {result.articles.length === 0 ? (
            <div className="rounded-xl border border-white/[0.07] bg-white/[0.02] p-4 text-[11px] text-slate-400">
              No matching articles were returned. Try a broader phrase or a different keyword.
            </div>
          ) : (
            <div className="space-y-2">
              {result.articles.map((article) => (
                <article key={article.url} className="rounded-xl border border-white/[0.07] bg-white/[0.018] p-3.5 sm:p-4">
                  <div className="flex flex-wrap items-center gap-2 text-[9px] text-slate-500">
                    <span className="font-semibold uppercase tracking-wider text-cyan-200">{article.source}</span>
                    <span>·</span>
                    <span>{article.publisher}</span>
                    {article.sourceCountry && <><span>·</span><span>{article.sourceCountry}</span></>}
                    {article.language && <><span>·</span><span>{article.language}</span></>}
                  </div>
                  <h3 className="mt-2 text-xs font-semibold leading-5 text-slate-100">{article.title}</h3>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[9px] text-slate-500">{article.seenAt ? `Provider seen date: ${article.seenAt}` : "Provider date unavailable"}</span>
                    <a href={article.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-200 hover:text-emerald-100">
                      Open original source <ExternalLink size={11} />
                    </a>
                  </div>
                </article>
              ))}
            </div>
          )}
          <p className="mt-3 text-[9px] leading-5 text-slate-500">{result.disclaimer}</p>
        </div>
      )}

      {!result && !error && (
        <p className="mt-3 text-[9px] leading-5 text-slate-600">Search runs on demand. Results are not yet saved to your workspace or monitored on a schedule.</p>
      )}
    </section>
  );
}
