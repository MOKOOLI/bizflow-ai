# Product strategy

## Beachhead customer

Independent online retailers and small DTC teams with enough order volume to feel the cost of missed follow-up, but without a dedicated revenue-operations team.

## First paid outcome

Recover qualified buying intent. The pilot should focus on one workflow, one commerce integration, and one measurable customer segment.

## First workflow

- Trigger: abandoned checkout or a high-intent customer event from a verified store webhook.
- Context: customer consent, cart/order state, product availability, prior contact history.
- Decision: eligibility, quiet hours, suppression rules, and merchant policy.
- Draft: AI prepares a context-grounded follow-up.
- Approval: merchant approves during the pilot.
- Delivery: send through an approved provider adapter.
- Measurement: record delivery, click, purchase, timestamp, order ID, and attribution window.

## Revenue measurement

Report three distinct values:
1. **Observed conversion revenue:** purchases after an eligible workflow touch within the declared attribution window.
2. **Influenced revenue:** observed conversion revenue associated with a workflow, with no causal claim.
3. **Incremental lift:** only estimate after a valid holdout or randomized experiment.

Never label all post-message purchases as revenue caused by AI.

## Pilot success criteria

Agree on baseline, eligible audience, attribution window, opt-out rate, delivery cost, gross margin, and success threshold with each merchant before activation.

## Pricing hypothesis

Starter / Growth / Business tiers are hypotheses, not validated prices. Validate willingness to pay through interviews and paid pilots before implementing billing.
