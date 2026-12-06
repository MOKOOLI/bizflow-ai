# Market signal monitoring

This milestone turns active workspace watchlist topics into a persistent, source-linked signal feed.

## How refresh works

- A signed-in workspace member with a non-viewer role can request a manual refresh from the Market Intelligence page.
- Cross-origin refresh requests are rejected when an Origin header is supplied. A database-backed, workspace-wide five-minute cooldown prevents repeated refreshes and concurrent duplicate runs.
- The server loads at most five active watchlist topics for the authenticated user's primary workspace.
- Each topic is queried against the fixed GDELT DOC API endpoint. Requests run with a seven-second timeout and a maximum of ten headlines per topic.
- Only HTTPS article links without embedded credentials are accepted. Tracking parameters and URL fragments are removed before deduplication.
- Signals are stored per organization. A unique organization + canonical URL constraint collapses duplicates across repeated refreshes and overlapping topics.
- First-seen and last-seen timestamps are retained. The highest observed headline score and its explanation are preserved.

## Explainable headline triage

The score is a simple deterministic heuristic, not a machine-learning prediction:

- Base score: 30.
- +25 when the watchlist term appears in the headline.
- +22 for a potentially material event keyword (for example, acquisition, funding, recall, lawsuit, breach, regulation, or launch).
- Otherwise +12 for a business activity keyword (for example, earnings, revenue, expansion, pricing, trial, or growth).
- +5 when publisher metadata is available.
- Score is capped at 95.

Impact labels are derived from the event keyword groups. The UI exposes the reasons behind each score. This is a triage aid only; it does not establish factual accuracy, business impact, investment value, or future outcomes.

## API

| Method | Endpoint | Behavior |
| --- | --- | --- |
| GET | `/api/market-intelligence/signals` | Return up to 60 saved signals for the current workspace, sorted by score and recency. |
| POST | `/api/market-intelligence/signals` | Manually refresh up to five active watchlist terms and upsert source-backed headlines. |

Both endpoints require a verified session and run database access through the tenant context. Refresh additionally checks the workspace role and rejects viewers. Workspace identifiers are never accepted from the browser.

## Database

Apply `db/migrations/0010_market_signals.sql` after `0009_market_watchlists.sql`. The migration creates an organization-scoped signal table with forced row-level security and a unique organization/canonical-URL index, plus a tenant-protected refresh cooldown record.

## Current limits

- Manual refresh only; no scheduled job or email/Slack alert is enabled. Each workspace can start at most one refresh every five minutes.
- GDELT is the only connected news discovery provider in this milestone.
- At most five watchlist terms and fifty article results are processed per refresh.
- The Opportunity Radar sample cards elsewhere on the page remain illustrative and are not calculated from these saved signals yet.
