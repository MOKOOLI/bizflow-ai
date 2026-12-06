# Market Intelligence Agent — foundation

## Purpose

Build a source-grounded market monitoring workflow that turns external signals into reviewable business opportunities. The first release is a decision-support tool, not an autonomous strategy or investment adviser.

## First customer profile

Start with founder-led digital businesses, e-commerce operators, and small healthcare / life-science service providers that need structured competitor and market monitoring but lack a dedicated analyst.

## MVP workflow

1. Define a workspace watchlist: sectors, competitors, geographies, keywords, and customer segments.
2. Collect permitted public information from configured sources (official company pages, public filings, product changelogs, public procurement notices, reputable news, and approved industry feeds).
3. Normalize each observation into a signal with source URL, publisher, publication date, retrieval timestamp, geography, category, and raw excerpt.
4. Deduplicate repeated stories and link multiple sources that report the same underlying event.
5. Ask an AI model to summarize only the supplied evidence, identify what is fact vs interpretation, and list unanswered questions.
6. Score priority transparently using configurable dimensions: relevance, potential impact, source reliability, recency, and confidence. Never present the score as an objective market truth.
7. Route low-confidence or high-impact claims to a human review queue.
8. Generate a weekly brief with evidence links, competitor changes, emerging demand themes, risks, and recommended validation experiments.
9. Track whether an opportunity was validated through interviews, pilots, or observed customer behavior.

## Initial signal schema

- id
- workspace_id
- source_url
- source_name
- published_at
- retrieved_at
- geography
- sector
- entity_name
- signal_type
- headline
- evidence_excerpt
- summary
- fact_or_interpretation
- reliability
- confidence
- priority_score
- review_status
- reviewed_by
- content_hash

## Trust and safety requirements

- Preserve source attribution and retrieval timestamps.
- Respect robots.txt, site terms, API terms, copyright, rate limits, and data licenses.
- Do not scrape behind logins, paywalls, or technical access controls.
- Do not infer confidential competitor information.
- Separate verified facts from AI-generated hypotheses.
- Do not fabricate market size, pricing, customer demand, or competitor capabilities.
- Require human approval before outbound messages, purchases, pricing changes, or other external actions.
- For healthcare signals, do not process identifiable patient information in the market-monitoring pipeline and do not make clinical recommendations.
- Clearly label demo records and never mix them with live source-backed records.

## Priority score (initial hypothesis)

A transparent weighted score can be tested as:

priority = 0.30 * relevance + 0.25 * potential_impact + 0.20 * source_reliability + 0.15 * recency + 0.10 * confidence

Each input is normalized to 0–100. Weights are product hypotheses and must be configurable; the score is a triage aid, not a probability or forecast.

## First source connectors

1. Official company / competitor newsrooms and changelogs.
2. Public government and regulator publications.
3. Public procurement / tender notices where terms permit.
4. Public product catalogues and pricing pages where permitted.
5. Licensed news and industry data APIs.

Do not add a connector until its terms, update frequency, geography coverage, and attribution requirements are documented.

## Validation plan

- Interview 10 potential users across e-commerce, health operations, and life-science services.
- Ask them to share one recurring monitoring task and the last decision it informed.
- Run a two-week concierge pilot using a narrow watchlist.
- Measure time saved, signal relevance, source verification rate, review burden, and actions taken.
- Charge only after the pilot demonstrates recurring value.

## Current implementation status

The /market-intelligence page is an authenticated UI foundation with illustrative records. It is not connected to live sources, an LLM, or scheduled collection. The next engineering milestones are watchlist persistence, source connectors, evidence storage, deduplication, review queue, and scheduled brief generation.
