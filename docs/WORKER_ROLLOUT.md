# Worker rollout and safety checklist

This document describes a controlled rollout. It does **not** apply database migrations, configure secrets, deploy a worker, or enable customer messaging.

## Current implementation boundary

The application currently provides:
- Tenant-scoped workflow and execution records.
- Secret-gated claim, heartbeat, complete, and fail endpoints.
- Fenced execution leases and bounded retry scheduling.
- A dedicated `withWorker` database context.
- Idempotent initialization of step-ledger rows from strictly validated workflow definitions.
- Step start, completion, and failure transitions fenced by the current execution lease.
- Per-step attempt limits and recovery of a step left running by an expired prior execution lease.
- Execution completion blocked until every expected workflow step has succeeded.
- A durable per-step ledger with tenant-scoped uniqueness (migration 0018) and per-step fencing (migration 0019).
- A strict version-1 workflow definition validator with a small trigger and step-type allowlist.

These endpoints manage state only. They do not execute workflow actions, call external providers, or send customer messages.

An authenticated, read-only dry-run inspection endpoint is also available for a specific execution. It validates the workflow definition and step ledger, reports the next eligible stage or human-approval gate, and explicitly reports that no database writes, provider calls, or customer contact occurred. It is an inspection aid, not an execution engine.

## Database migration order

For a fresh database, apply the full migration history in numeric order. For an existing database, verify its migration history before applying only the missing migrations.

The latest worker-related sequence is:

1. `0015_customer_contact_suppression.sql`
2. `0016_workflow_worker_leases.sql`
3. `0017_worker_rls_scope.sql`
4. `0018_workflow_execution_steps.sql`
5. `0019_workflow_step_fencing.sql`
6. `0020_worker_recovery_draft_input.sql` — narrowly scoped, read-only draft-input capability and its RLS policy.
7. `0021_version_bound_recovery_approvals.sql` — immutable draft-version binding for human approvals.
8. `0022_recovery_approval_step_ledger.sql` — durable ledger integration for recovery approvals.
9. `0023_isolated_draft_input_capability.sql` — removes GUC-only draft-input access and requires a dedicated database login with a database-side organization scope.

The sequence above is a summary of the latest worker/recovery-related migrations, not a substitute for checking the complete migration history and the exact filenames in the repository. Do not skip earlier migrations or apply a migration twice manually without checking its idempotency and current schema. Back up the database and test the complete sequence against a disposable database first.

Worker RLS access is limited to the worker tables explicitly listed in the earlier migrations; membership-based application access is retained. Migration 0023 additionally requires separately provisioned `bizflow_draft_input` and `bizflow_draft_input_owner` roles before it can be applied. The private role-to-organization scope table and its scope-check function are owned by the NOLOGIN owner role, not the application or capability login.

## Worker secret and deployment

Before deploying a worker:
- Generate a high-entropy secret of at least 32 characters.
- Configure `BIZFLOW_WORKER_SECRET` only in the worker's trusted runtime and the protected application environment that validates requests.
- Configure `BIZFLOW_WORKER_ALLOWED_ORGANIZATIONS` with an explicit comma-separated allowlist of organization UUIDs; missing or malformed scope must keep the worker unavailable.
- Treat the shared secret as process authentication, not tenant identity: every holder can act within the configured allowlist. Use separate credentials and separately scoped deployments where worker-process isolation is required.
- Provision `bizflow_draft_input_owner` as `NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`. The migration runner must be allowed to `SET ROLE bizflow_draft_input_owner`; do not grant this membership to the application runtime role.
- Provision `bizflow_draft_input` as a dedicated LOGIN role on the database connection used only for the draft-input projection. It must be `LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS`, with no role memberships. The migration and runtime connection both verify these attributes; do not grant it membership in the application or worker database roles.
- Configure `BIZFLOW_DRAFT_INPUT_DATABASE_URL` only in the trusted server runtime. It must authenticate as `bizflow_draft_input`, not reuse `DATABASE_URL`.
- After migration 0023, have the database operator insert one `worker_private.draft_input_role_scopes` row for each explicitly approved organization UUID and the exact authenticated login role name. Do this from a database-owner session; never expose the private scope table to application or capability logins. The table owner is `bizflow_draft_input_owner`, and the capability login receives no table privileges. Keep this database-side scope aligned with `BIZFLOW_WORKER_ALLOWED_ORGANIZATIONS`; the API allowlist and database allowlist are independent checks.
- The NOLOGIN function-owner role receives column-level SELECT only for the minimal projection inputs plus `organization_memberships(organization_id, user_id)`, which PostgreSQL must be able to evaluate because the existing permissive tenant policies reference membership rows. The membership table's own RLS remains active; the LOGIN capability role receives no direct table privileges and can invoke only the fenced projection function. The owner role receives no writes or customer contact columns, and no access to orders, approvals, or audit logs. The database policy checks `session_user`, which a caller cannot change with a session setting.
- Migration 0023 intentionally fails if either dedicated role has not been provisioned first. Apply it from a controlled migration-owner session with permission to assume `bizflow_draft_input_owner`; the application runtime must not own the private schema or scope table and must not be a member of the owner role. Do not create or alter production roles from the application runtime.
- Never put the secret in browser code, source control, logs, query strings, or customer-visible settings.
- Define a rotation procedure and rotate immediately if exposure is suspected.
- Keep the worker disabled until the database migrations and environment configuration have been independently verified.

## Safe activation gates

Do not enable real execution until all of these are implemented and tested:

- Expand the strict, versioned workflow-definition schema only through reviewed schema versions.
- Keep the explicit action allowlist narrow; unknown action types must fail closed. The current validator accepts draft preparation and human-approval steps only; the worker state endpoints do not execute them.
- PostgreSQL integration tests with RLS enabled, including cross-tenant denial and concurrent transition tests.
- Verify the draft-input login is separate from `DATABASE_URL`, has no elevated role attributes or role memberships, and is mapped only to the approved organizations in `worker_private.draft_input_role_scopes`.
- Approval state revalidation immediately before any consequential action.
- Fresh consent and suppression checks immediately before any customer contact.
- Provider-specific rate limits, timeouts, retries, and idempotency support.
- Redacted structured logs and audit events.
- A dry-run mode and an operator-controlled kill switch.

Email, SMS, WhatsApp, and other external customer communications must remain disabled until their dedicated approval, consent, suppression, and provider-delivery controls are complete.

Before any worker activation, use the dry-run inspection endpoint on a non-production execution and confirm it reports the expected next stage, missing/invalid ledger blockers, and the human-approval gate without changing execution or step rows.

## Rollout verification

After an approved deployment, verify in a non-production tenant first:
1. Migrations are present and schema constraints are valid.
2. A worker request without a secret receives `503`; an invalid secret receives `401`.
3. A valid claim returns only the tenant's eligible execution leases.
4. A stale execution lease cannot heartbeat, start, complete, or fail a step.
5. A step cannot be started twice by the same lease or beyond its attempt limit.
6. The approval step cannot start before draft preparation succeeds.
7. An execution cannot complete while a step is missing or unfinished.
8. The ordinary worker context cannot read customers, commerce events, approval requests, or audit logs; the isolated draft-input login can read only its explicitly granted projection columns for database-mapped organizations.
9. The draft-input login cannot read customer email, phone, name, commerce-order, approval, or audit data, and cannot access an organization absent from the database-side scope table.
10. No outbound provider call is made during this verification.

Production rollout requires explicit operator approval. Repository changes alone do not mean production is migrated or the worker is running.
