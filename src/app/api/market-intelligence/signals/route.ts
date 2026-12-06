import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth/server";
import { query, withTenant } from "@/lib/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const GDELT_ENDPOINT = "https://api.gdeltproject.org/api/v2/doc/doc";
const MAX_WATCH_TERMS = 5;
const MAX_RESULTS_PER_TERM = 10;

type Account = { id: string; primary_organization_id: string | null };
type WatchTerm = { id: string; term: string };
type GdeltArticle = {
  title?: unknown;
  url?: unknown;
  seendate?: unknown;
  domain?: unknown;
  language?: unknown;
  sourcecountry?: unknown;
};
type GdeltResponse = { articles?: unknown };
type NormalizedSignal = {
  watchlistId: string;
  matchedTerm: string;
  title: string;
  url: string;
  publisher: string;
  seenAt: string | null;
  language: string | null;
  sourceCountry: string | null;
  score: number;
  impact: "low" | "medium" | "high";
  reasons: string[];
};

async function getWorkspace() {
  const { data: session } = await auth.getSession();
  if (!session?.user?.id) return { error: "Unauthorized", status: 401 as const };
  const [account] = await query<Account>`
    SELECT id, primary_organization_id
    FROM app_users
    WHERE auth_subject = ${session.user.id}
    LIMIT 1
  `;
  if (!account?.primary_organization_id) {
    return { error: "Workspace setup required", status: 403 as const };
  }
  return { userId: account.id, organizationId: account.primary_organization_id };
}

function safeText(value: unknown, fallback: string, maxLength: number): string {
  if (typeof value !== "string") return fallback;
  return value.replace(/[\u0000-\u001f]/g, " ").trim().slice(0, maxLength) || fallback;
}

function canonicalizeArticleUrl(value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || !url.hostname || url.username || url.password) return null;
    url.hash = "";
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_.+|gclid|fbclid|mc_cid|mc_eid|ref)$/i.test(key)) url.searchParams.delete(key);
    }
    return url.toString().slice(0, 2048);
  } catch {
    return null;
  }
}

function scoreSignal(title: string, term: string, publisher: string): { score: number; impact: "low" | "medium" | "high"; reasons: string[] } {
  const text = title.toLowerCase();
  const reasons: string[] = [];
  let score = 30;

  if (text.includes(term.toLowerCase())) {
    score += 25;
    reasons.push("Watchlist term appears in the headline");
  }

  const highImpact = [
    "acquisition", "merger", "funding", "investment", "launch", "partnership",
    "recall", "lawsuit", "breach", "bankruptcy", "investigation", "regulation",
    "approval", "shutdown", "layoff"
  ];
  const mediumImpact = [
    "earnings", "revenue", "expansion", "pricing", "product", "trial",
    "market share", "contract", "competition", "growth"
  ];
  const matchedHigh = highImpact.filter((word) => text.includes(word));
  const matchedMedium = mediumImpact.filter((word) => text.includes(word));

  if (matchedHigh.length > 0) {
    score += 22;
    reasons.push(`Potentially material event keyword: ${matchedHigh.slice(0, 2).join(", ")}`);
  } else if (matchedMedium.length > 0) {
    score += 12;
    reasons.push(`Business activity keyword: ${matchedMedium.slice(0, 2).join(", ")}`);
  }

  if (publisher !== "Unknown publisher") {
    score += 5;
    reasons.push("Publisher metadata is available");
  }

  const impact = matchedHigh.length > 0 ? "high" : matchedMedium.length > 0 ? "medium" : "low";
  return { score: Math.min(95, score), impact, reasons };
}

async function retrieveForTerm(term: WatchTerm): Promise<{
  term: string;
  signals: NormalizedSignal[];
  error?: string;
}> {
  const upstream = new URL(GDELT_ENDPOINT);
  upstream.searchParams.set("query", term.term);
  upstream.searchParams.set("mode", "ArtList");
  upstream.searchParams.set("format", "json");
  upstream.searchParams.set("sort", "HybridRel");
  upstream.searchParams.set("maxrecords", String(MAX_RESULTS_PER_TERM));

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 7000);
  try {
    const response = await fetch(upstream, {
      method: "GET",
      headers: { Accept: "application/json", "User-Agent": "BizFlow-MarketIntelligence/1.0" },
      signal: controller.signal,
      cache: "no-store"
    });
    if (!response.ok) return { term: term.term, signals: [], error: "Source unavailable" };

    let payload: GdeltResponse;
    try {
      payload = (await response.json()) as GdeltResponse;
    } catch {
      return { term: term.term, signals: [], error: "Unreadable source response" };
    }

    const articles = Array.isArray(payload?.articles) ? payload.articles : [];
    const signals = articles
      .filter((article): article is GdeltArticle => typeof article === "object" && article !== null)
      .slice(0, MAX_RESULTS_PER_TERM)
      .flatMap((article) => {
        const url = canonicalizeArticleUrl(article.url);
        if (!url) return [];
        const title = safeText(article.title, "Untitled article", 500);
        const publisher = safeText(article.domain, "Unknown publisher", 200);
        const scored = scoreSignal(title, term.term, publisher);
        return [{
          watchlistId: term.id,
          matchedTerm: term.term,
          title,
          url,
          publisher,
          seenAt: safeText(article.seendate, "", 40) || null,
          language: safeText(article.language, "", 40) || null,
          sourceCountry: safeText(article.sourcecountry, "", 80) || null,
          ...scored
        }];
      });

    return { term: term.term, signals };
  } catch (error) {
    const timedOut = error instanceof Error && error.name === "AbortError";
    return { term: term.term, signals: [], error: timedOut ? "Source timed out" : "Source request failed" };
  } finally {
    clearTimeout(timeout);
  }
}

export async function GET() {
  try {
    const workspace = await getWorkspace();
    if ("error" in workspace) {
      return NextResponse.json({ error: workspace.error }, { status: workspace.status });
    }

    const items = await withTenant(workspace.userId, workspace.organizationId, async (client) => {
      const result = await client.query(
        `SELECT id, matched_term, title, canonical_url, publisher, source, language,
                source_country, source_seen_at, first_seen_at, last_seen_at,
                relevance_score, impact, scoring_reasons,
                review_status, reviewed_by, reviewed_at, review_note
         FROM market_signals
         WHERE organization_id = $1
         ORDER BY relevance_score DESC, last_seen_at DESC
         LIMIT 60`,
        [workspace.organizationId]
      );
      return result.rows;
    });

    return NextResponse.json({ items }, {
      headers: { "Cache-Control": "private, no-store, max-age=0" }
    });
  } catch {
    return NextResponse.json({ error: "Unable to load saved market signals." }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  try {
    const workspace = await getWorkspace();
    if ("error" in workspace) {
      return NextResponse.json({ error: workspace.error }, { status: workspace.status });
    }

    const origin = request.headers.get("origin");
    if (origin) {
      try {
        if (new URL(origin).origin !== request.nextUrl.origin) {
          return NextResponse.json({ error: "Cross-origin refresh requests are not allowed." }, { status: 403 });
        }
      } catch {
        return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
      }
    }

    const canRefresh = await withTenant(workspace.userId, workspace.organizationId, async (client) => {
      const membership = await client.query<{ role: string }>(
        "SELECT role FROM organization_memberships WHERE organization_id = $1 AND user_id = $2 LIMIT 1",
        [workspace.organizationId, workspace.userId]
      );
      return Boolean(membership.rows[0] && membership.rows[0].role !== "viewer");
    });

    if (!canRefresh) {
      return NextResponse.json({ error: "Your workspace role cannot start a market signal refresh." }, { status: 403 });
    }

    const watchTerms = await withTenant(workspace.userId, workspace.organizationId, async (client) => {
      const result = await client.query<WatchTerm>(
        `SELECT id, term
         FROM market_watchlists
         WHERE organization_id = $1 AND active = true
         ORDER BY updated_at DESC
         LIMIT $2`,
        [workspace.organizationId, MAX_WATCH_TERMS]
      );
      return result.rows;
    });

    if (watchTerms.length === 0) {
      return NextResponse.json({ error: "Add at least one company or topic to your watchlist first." }, { status: 409 });
    }

    const refreshSlot = await withTenant(workspace.userId, workspace.organizationId, async (client) => {
      const result = await client.query<{ last_started_at: string }>(
        `INSERT INTO market_signal_refreshes (organization_id, last_started_at, started_by)
         VALUES ($1, now(), $2)
         ON CONFLICT (organization_id)
         DO UPDATE SET last_started_at = now(), started_by = EXCLUDED.started_by, updated_at = now()
         WHERE market_signal_refreshes.last_started_at <= now() - interval '5 minutes'
         RETURNING last_started_at`,
        [workspace.organizationId, workspace.userId]
      );
      return result.rows[0] ?? null;
    });

    if (!refreshSlot) {
      return NextResponse.json(
        { error: "A refresh was started recently. Please wait five minutes before refreshing again." },
        { status: 429, headers: { "Retry-After": "300", "Cache-Control": "private, no-store" } }
      );
    }

    const batches = await Promise.all(watchTerms.map(retrieveForTerm));
    const collected = batches.flatMap((batch) => batch.signals);
    let insertedOrUpdated = 0;

    if (collected.length > 0) {
      insertedOrUpdated = await withTenant(workspace.userId, workspace.organizationId, async (client) => {
        let changed = 0;
        for (const signal of collected) {
          const result = await client.query(
            `INSERT INTO market_signals (
               organization_id, watchlist_id, matched_term, title, canonical_url,
               publisher, source, language, source_country, source_seen_at,
               relevance_score, impact, scoring_reasons
             )
             VALUES ($1, $2, $3, $4, $5, $6, 'GDELT', $7, $8, $9, $10, $11, $12::jsonb)
             ON CONFLICT (organization_id, canonical_url)
             DO UPDATE SET
               watchlist_id = EXCLUDED.watchlist_id,
               matched_term = CASE
                 WHEN EXCLUDED.relevance_score >= market_signals.relevance_score
                 THEN EXCLUDED.matched_term ELSE market_signals.matched_term END,
               title = EXCLUDED.title,
               publisher = EXCLUDED.publisher,
               language = COALESCE(EXCLUDED.language, market_signals.language),
               source_country = COALESCE(EXCLUDED.source_country, market_signals.source_country),
               source_seen_at = COALESCE(EXCLUDED.source_seen_at, market_signals.source_seen_at),
               relevance_score = GREATEST(market_signals.relevance_score, EXCLUDED.relevance_score),
               impact = CASE
                 WHEN EXCLUDED.relevance_score >= market_signals.relevance_score
                 THEN EXCLUDED.impact ELSE market_signals.impact END,
               scoring_reasons = CASE
                 WHEN EXCLUDED.relevance_score >= market_signals.relevance_score
                 THEN EXCLUDED.scoring_reasons ELSE market_signals.scoring_reasons END,
               last_seen_at = now(),
               updated_at = now()
             RETURNING id`,
            [
              workspace.organizationId,
              signal.watchlistId,
              signal.matchedTerm,
              signal.title,
              signal.url,
              signal.publisher,
              signal.language,
              signal.sourceCountry,
              signal.seenAt,
              signal.score,
              signal.impact,
              JSON.stringify(signal.reasons)
            ]
          );
          if (result.rowCount) changed += 1;
        }
        return changed;
      });
    }

    const failures = batches.filter((batch) => batch.error).map((batch) => ({
      term: batch.term,
      error: batch.error
    }));

    return NextResponse.json({
      refreshedAt: new Date().toISOString(),
      termsChecked: watchTerms.length,
      articlesDiscovered: collected.length,
      signalsUpserted: insertedOrUpdated,
      duplicateUrlsCollapsed: Math.max(0, collected.length - new Set(collected.map((item) => item.url)).size),
      failures,
      disclaimer: "Scores are transparent headline heuristics for triage, not verified impact, investment advice, or factual conclusions."
    }, {
      headers: { "Cache-Control": "private, no-store, max-age=0" }
    });
  } catch {
    return NextResponse.json({ error: "Unable to refresh market signals. Please try again." }, { status: 500 });
  }
}
