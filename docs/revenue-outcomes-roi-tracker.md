# Revenue Outcomes & ROI Tracker

## Purpose
Record manually measured outcomes against completed business action plans. This is an evidence log, not an accounting system or forecast.

## API
- `GET /api/market-intelligence/revenue-outcomes`: returns up to 100 tenant-scoped measurements, completed plans eligible for measurement, and aggregate totals grouped by currency.
- `POST /api/market-intelligence/revenue-outcomes`: records measured revenue, savings, and costs for a completed plan.

## Data and validation
- Each measurement has a reporting period, ISO 4217 currency code, non-negative amounts with up to two decimal places, and an optional evidence note.
- A plan can have one measurement per reporting period.
- Only completed action plans in the authenticated primary workspace are eligible.
- RLS and workspace membership scope every record to its organization.
- Aggregates are never combined across different currencies.

## Limitations
Values are entered manually by workspace members and are not independently verified. There is no bank, payment processor, accounting, CRM, or analytics integration. The tracker does not calculate forecasts or claim causal ROI. Apply migration `0013_revenue_outcomes.sql` after migrations 0009–0012 before using persisted outcomes.
