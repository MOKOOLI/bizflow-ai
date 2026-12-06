# Business Action Planner

The planner converts a market candidate into a structured draft action plan for workspace review.

## API
- `GET /api/market-intelligence/action-plans`: list tenant-scoped plans.
- `POST /api/market-intelligence/action-plans`: create a proposed plan from a signal marked `watching`.
- `PATCH /api/market-intelligence/action-plans`: approve, reject, or mark a plan completed.

## Workflow
Plans include a title, recommended action, rationale, and explicitly unverified impact hypothesis. New plans always start as `proposed`. Non-viewer workspace members can create and review plans. Viewer members have read-only access.

## Safety
Approval only records a human decision in the workspace. It does not execute the recommended action, contact customers, change prices, issue refunds, or trigger third-party services. Impact hypotheses are not forecasts or guaranteed outcomes.

## Database
Apply `db/migrations/0012_business_action_plans.sql` after migrations 0009–0011. This migration has not been applied to any hosted database by this code change alone.
