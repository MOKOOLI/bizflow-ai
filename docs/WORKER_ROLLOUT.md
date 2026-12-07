# Worker rollout and safety checklist

This document describes a controlled rollout. It does **not** apply database migrations, configure secrets, deploy a worker, or enable customer messaging.

## Current implementation boundary

The application currently provides:
- Tenant-scoped workflow and execution records.
- Secret-gated claim, heartbeat, complete, and fail endpoints.
- Fenced execution leases and bounded retry scheduling.
- A dedicated `withWorker` database context.
- A lease-fenced endpoint that idempotently seeds pending step-ledger rows from a validated workflow definition; it does not execute those steps.
- A durable per-step ledger schema (migration 0018).
- A strict version-1 workflow definition validator with a small trigger and step-type allowlist.

The worker endpoints can lease executions and initialize their durable step ledger from a strictly validated workflow definition. Step initialization is idempotent and fenced by the current, unexpired lease. It does not execute step actions, call external providers, or send customer messages.

## Database migration order

For a fresh database, apply the full migration history in numeric order. For an existing database, verify its migration history before applying only the missing migrations.

The latest worker-related sequence is:

1. `0015_customer_contact_suppression.sql`
2. `0016_workflow_worker_leases.sql`
3. `0017_worker_rls_scope.sql`
4. `0018_workflow_execution_steps.sql`

Do not skip earlier migrations or apply a migration twice manually without checking its idempotency and current schema. Back up the database and test the complete sequence against a disposable database first.

Migration 0018 creates `workflow_execution_steps`, with tenant-scoped uniqueness for both a step within an execution and its idempotency key. Worker RLS access is limited to this ledger plus `workflows` and `workflow_executions`; membership-based application access is retained.

## Worker secret and deployment

Before deploying a worker:
- Generate a high-entropy secret of at least 32 characters.
- Configure `BIZFLOW_WORKER_SECRET` only in the worker's trusted runtime and the protected application environment that validates requests.
- Never put the secret in browser code, source control, logs, query strings, or customer-visible settings.
- Define a rotation procedure and rotate immediately if exposure is suspected.
- Keep the worker disabled until the database migrations and environment configuration have been independently verified.

## Safe activation gates

Do not enable real execution until all of these are implemented and tested:

- Expand the strict, versioned workflow-definition schema only through reviewed schema versions.
- Keep the explicit action allowlist narrow; unknown action types must fail closed. The current validator accepts draft preparation and human-approval steps only; it does not execute them.
- Per-step idempotency and durable state transitions.
- Approval state revalidation immediately before any consequential action.
- Fresh consent and suppression checks immediately before any customer contact.
- Provider-specific rate limits, timeouts, retries, and idempotency support.
- Redacted structured logs and audit events.
- Integration tests against PostgreSQL with RLS enabled, including cross-tenant denial tests.
- A dry-run mode and an operator-controlled kill switch.

Email, SMS, WhatsApp, and other external customer communications must remain disabled until their dedicated approval, consent, suppression, and provider-delivery controls are complete.

## Rollout verification

After an approved deployment, verify in a non-production tenant first:
1. Migrations are present and schema constraints are valid.
2. A worker request without a secret receives `503`; an invalid secret receives `401`.
3. A valid claim returns only the tenant's eligible execution leases.
4. A stale lease cannot heartbeat, complete, or fail an execution.
5. The worker context cannot read customers, commerce events, approval requests, or audit logs.
6. Step idempotency constraints reject duplicate keys within a tenant.
7. No outbound provider call is made during this verification.

Production rollout requires explicit operator approval. This repository change alone does not mean production is migrated or the worker is running.
