# Opportunity & Threat Engine

This milestone derives review candidates from saved market signals that a workspace member has explicitly marked as `watching`.

## Endpoint

`GET /api/market-intelligence/opportunities`

- Requires an authenticated user and primary workspace.
- Uses tenant-scoped database access.
- Reads only `market_signals` rows with `review_status = 'watching'`.
- Returns up to 60 candidates with source URL, matched watchlist term, classification reasons, and a transparent priority score.

## Classification

A deterministic headline keyword ruleset classifies candidate headlines as opportunities or threats. Threat keywords take precedence when both sets match. Headlines without a matching keyword are omitted from the candidate list.

The priority score starts with the existing headline relevance score and adds a bounded keyword-match adjustment, capped at 99. This is a triage heuristic, not a machine-learning prediction or verified impact assessment.

## Safety and limitations

- A candidate is not a confirmed opportunity, threat, forecast, or business outcome.
- Source links are retained so a reviewer can inspect the original evidence.
- No external outreach, discounts, refunds, or other actions are performed.
- No additional database migration is required; this feature reads the existing market signal and review fields.
