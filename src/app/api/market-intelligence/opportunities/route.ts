import { NextResponse } from "next/server";
import { auth } from "@/lib/auth/server";
import { query, withTenant } from "@/lib/db";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type Account = { id: string; primary_organization_id: string | null };
type Signal = {
  id: string;
  matched_term: string;
  title: string;
  canonical_url: string;
  publisher: string;
  source: string;
  relevance_score: number;
  impact: "low" | "medium" | "high";
  scoring_reasons: string[] | unknown;
  review_status: "watching";
  reviewed_at: string | null;
};

const threatTerms = [
  "recall", "lawsuit", "breach", "bankruptcy", "investigation", "fine",
  "penalty", "shutdown", "layoff", "outage", "vulnerability", "fraud",
  "decline", "loss", "disruption", "sanction", "warning"
];
const opportunityTerms = [
  "expansion", "funding", "launch", "partnership", "approval", "growth",
  "investment", "contract", "demand", "adoption", "market entry", "capacity",
  "acquisition", "new product", "record sales"
];

function classify(title: string, baseScore: number) {
  const normalized = title.toLowerCase();
  const threats = threatTerms.filter((term) => normalized.includes(term));
  const opportunities = opportunityTerms.filter((term) => normalized.includes(term));

  // Risk terms take precedence when a headline contains mixed signals.
  if (threats.length) {
    return {
      kind: "threat" as const,
      score: Math.min(99, baseScore + Math.min(15, threats.length * 5)),
      reasons: threats.slice(0, 3).map((term) => `Risk keyword: ${term}`)
    };
  }
  if (opportunities.length) {
    return {
      kind: "opportunity" as const,
      score: Math.min(99, baseScore + Math.min(15, opportunities.length * 5)),
      reasons: opportunities.slice(0, 3).map((term) => `Growth keyword: ${term}`)
    };
  }
  return null;
}

export async function GET() {
  try {
    const { data: session } = await auth.getSession();
    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    const [account] = await query<Account>`
      SELECT id, primary_organization_id
      FROM app_users
      WHERE auth_subject = ${session.user.id}
      LIMIT 1
    `;
    if (!account?.primary_organization_id) {
      return NextResponse.json({ error: "Workspace setup required" }, { status: 403 });
    }

    const signals = await withTenant(account.id, account.primary_organization_id, async (client) => {
      const result = await client.query<Signal>(
        `SELECT id, matched_term, title, canonical_url, publisher, source,
                relevance_score, impact, scoring_reasons, review_status, reviewed_at
         FROM market_signals
         WHERE organization_id = $1 AND review_status = 'watching'
         ORDER BY relevance_score DESC, last_seen_at DESC
         LIMIT 60`,
        [account.primary_organization_id]
      );
      return result.rows;
    });

    const candidates = signals.flatMap((signal) => {
      const classification = classify(signal.title, Number(signal.relevance_score) || 0);
      if (!classification) return [];
      return [{
        signalId: signal.id,
        title: signal.title,
        matchedTerm: signal.matched_term,
        sourceUrl: signal.canonical_url,
        publisher: signal.publisher,
        source: signal.source,
        baseRelevance: Number(signal.relevance_score) || 0,
        impact: signal.impact,
        reviewedAt: signal.reviewed_at,
        kind: classification.kind,
        priorityScore: classification.score,
        reasons: classification.reasons,
        reviewStatus: signal.review_status
      }];
    });

    return NextResponse.json({
      items: candidates,
      counts: {
        opportunities: candidates.filter((item) => item.kind === "opportunity").length,
        threats: candidates.filter((item) => item.kind === "threat").length,
        reviewedSignals: signals.length
      },
      methodology: "Deterministic headline keyword rules applied only to human-reviewed watching signals. Scores are triage priorities, not verified impact or forecasts."
    }, { headers: { "Cache-Control": "private, no-store, max-age=0" } });
  } catch {
    return NextResponse.json({ error: "Unable to build opportunity and threat candidates." }, { status: 500 });
  }
}
