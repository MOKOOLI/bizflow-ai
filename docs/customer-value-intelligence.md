# Customer Value Intelligence

## Purpose
Provide a transparent RFM-style operational view using customer records and normalized commerce orders already stored in the workspace.

## Metrics
- Total customers in the current workspace.
- Repeat buyers: at least two valid (non-cancelled, non-refunded, non-failed, non-trash) orders.
- At-risk: at least two valid orders and no valid order in the last 90 days.
- New: exactly one valid order in the last 30 days.
- No orders: customer records with no matching valid commerce order.
- Highest recorded customer value is ranked per currency; currencies are never added together.

The customer-level table displays recorded order count, sum of order totals, and most recent order date. Recorded value is gross order value, not profit or margin.

## Limitations
- Requires normalized commerce orders and customer links from a connected source.
- Segments are deterministic heuristics, not predictive models or verified churn probabilities.
- Does not infer marketing consent or trigger customer outreach.
- No additional database migration is required.
