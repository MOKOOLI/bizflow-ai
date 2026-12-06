# Architecture guardrails

## Initial logical components

- Web application: dashboard, customer timeline, workflow builder, approval inbox.
- API layer: authenticated, organization-scoped server routes.
- Event intake: signed webhook verification, schema validation, idempotency.
- Workflow runner: durable state machine with retries and dead-letter handling.
- AI adapter: provider-agnostic server-side interface with prompt versioning.
- Integrations: isolated adapters for commerce and messaging providers.
- Measurement: event ledger and explicit attribution policy.

## Required invariants

- Every tenant-owned row carries an organization identifier.
- Every read and write verifies organization membership on the server.
- Provider credentials are encrypted at rest and never exposed to client bundles.
- Webhooks are signature-verified and deduplicated by provider + event ID.
- External side effects use idempotency keys and bounded retries.
- Refunds, discounts, order changes, and bulk outbound actions require explicit policy checks and approval.
- Audit events record actor, organization, action, target, timestamp, and outcome.
- Consent, unsubscribe, suppression, and quiet-hour rules are enforced before sending.
- Usage is metered by tenant and action category.

## Tenant transaction contract

After authenticating a user, the server must derive the user ID from a verified server-side session. For every tenant-scoped database operation, use a transaction and set both the organization and user context before querying. The RLS policies enforce membership themselves; the application helper also performs an explicit membership check:

```sql
BEGIN;
SELECT set_config('app.organization_id', '<organization-uuid-from-request>', true);
SELECT set_config('app.user_id', '<user-uuid-from-verified-session>', true);
-- tenant-scoped reads and writes
COMMIT;
```

The value must come from a membership check, never from an untrusted browser parameter. Use a least-privilege runtime database role; do not expose the owner connection string to the browser. The initial migration enables and forces row-level security on tenant-owned tables. Organization creation needs a server-controlled UUID and matching transaction context.

## Not yet implemented

Authentication, database access, tenant isolation enforcement, provider integrations, workflow execution, AI calls, billing, and production observability are not implemented in this initial UI foundation. Do not connect real customer data until these controls are in place and tested.
