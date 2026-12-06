import { NextRequest, NextResponse } from "next/server";
import { auth } from "@/lib/auth/server";
import { query } from "@/lib/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const GDELT_ENDPOINT = "https://api.gdeltproject.org/api/v2/doc/doc";
const MAX_QUERY_LENGTH = 160;
const MAX_RESULTS = 25;

type GdeltArticle = {
  title?: unknown;
  url?: unknown;
  seendate?: unknown;
  domain?: unknown;
  language?: unknown;
  sourcecountry?: unknown;
};

type GdeltResponse = { articles?: unknown };

function safeText(value: unknown, fallback: string, maxLength: number): string {
  if (typeof value !== "string") return fallback;
  return value.replace(/[\\u0000-\\u001f]/g, " ").trim().slice(0, maxLength) || fallback;
}

function cleanSearchTerm(value: string): string {
  return value
    .replace(/[<>\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_QUERY_LENGTH);
}

function isSafeArticleUrl(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 2048) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && Boolean(url.hostname);
  } catch {
    return false;
  }
}

export async function GET(request: NextRequest) {
  try {
    const { data: session } = await auth.getSession();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const [account] = await query<{ id: string; primary_organization_id: string | null }>`
      SELECT id, primary_organization_id
      FROM app_users
      WHERE auth_subject = ${session.user.id}
      LIMIT 1
    `;
    if (!account?.primary_organization_id) {
      return NextResponse.json({ error: "Workspace setup required" }, { status: 403 });
    }

    const term = cleanSearchTerm(request.nextUrl.searchParams.get("q") ?? "");
    if (term.length < 3) {
      return NextResponse.json(
        { error: "Search query must contain at least 3 characters." },
        { status: 400 }
      );
    }

    const upstream = new URL(GDELT_ENDPOINT);
    upstream.searchParams.set("query", term);
    upstream.searchParams.set("mode", "ArtList");
    upstream.searchParams.set("format", "json");
    upstream.searchParams.set("sort", "HybridRel");
    upstream.searchParams.set("maxrecords", String(MAX_RESULTS));

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    let response: Response;
    try {
      response = await fetch(upstream, {
        method: "GET",
        headers: { Accept: "application/json", "User-Agent": "BizFlow-MarketIntelligence/1.0" },
        signal: controller.signal,
        cache: "no-store"
      });
    } finally {
      clearTimeout(timeout);
    }

    if (!response.ok) {
      return NextResponse.json(
        { error: "The public news source is temporarily unavailable.", source: "GDELT" },
        { status: 502 }
      );
    }

    let payload: GdeltResponse;
    try {
      payload = (await response.json()) as GdeltResponse;
    } catch {
      return NextResponse.json(
        { error: "The public news source returned an unreadable response.", source: "GDELT" },
        { status: 502 }
      );
    }

    const rawArticles = Array.isArray(payload?.articles) ? payload.articles : [];
    const articles = rawArticles
      .filter((article): article is GdeltArticle => (
        typeof article === "object" && article !== null && isSafeArticleUrl((article as GdeltArticle).url)
      ))
      .slice(0, MAX_RESULTS)
      .map((article) => ({
        title: safeText(article.title, "Untitled article", 500),
        url: article.url as string,
        publisher: safeText(article.domain, "Unknown publisher", 200),
        seenAt: safeText(article.seendate, "", 40) || null,
        language: safeText(article.language, "", 40) || null,
        sourceCountry: safeText(article.sourcecountry, "", 80) || null,
        source: "GDELT"
      }));

    return NextResponse.json({
      query: term,
      source: "GDELT",
      retrievedAt: new Date().toISOString(),
      count: articles.length,
      articles,
      disclaimer: "Public news results are discovery signals, not verified facts or market forecasts. Open and review source material before acting."
    }, {
      headers: { "Cache-Control": "private, no-store, max-age=0" }
    });
  } catch (error) {
    const aborted = error instanceof Error && error.name === "AbortError";
    return NextResponse.json(
      { error: aborted ? "The news source timed out. Please retry." : "Unable to retrieve market signals." },
      { status: aborted ? 504 : 500 }
    );
  }
}
