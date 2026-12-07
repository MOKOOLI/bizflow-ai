# Workflow worker execution contract

## Current state

BizFlow currently records workflow executions and exposes tenant-scoped observability. It does **not** dispatch queued work, retry failed work, or send customer messages automatically. Migration `0016_workflow_execution_leases.sql` adds durable lease metadata only; it is not an activation switch.

## Required worker contract

1. **Tenant boundary first.** Every claim, heartbeat, completion, retry, and failure update must execute inside a transaction whose organization context was established from a verified internal job envelope or authenticated tenant session. Every query must include `organization_id`. Never use a global queue scan, `BYPASSRLS`, or a broadly privileged service role.
2. **Atomic claim.** Claim only due `queued`/retryable `failed` rows for one organization, using `FOR UPDATE SKIP LOCKED` and update the status, increment `attempt_count`, set `last_attempt_at`, `lease_token`, and `lease_expires_at` in the same transaction.
3. **Lease fencing.** Every heartbeat and terminal update must match both execution ID, organization ID, and the current lease token. A stale worker must not be able to complete a task after its lease has been reclaimed.
4. **Bounded retries.** Respect `max_attempts` (1–10). Retry only explicitly transient failures, set a future `scheduled_at` with bounded exponential backoff, and move exhausted work to terminal `failed`.
5. **Crash recovery.** Reclaim only `running` rows whose lease has expired. Record a stable error code and clear the old lease atomically.
6. **Approval and consent are hard gates.** `waiting_approval` is never claimable. No worker may send email, SMS, or WhatsApp until a separate provider integration, current consent/suppression re-check, human approval, idempotency, rate limits, and audit trail are implemented and tested.
7. **Operational controls.** Use a dedicated worker secret, constant-time credential comparison, request size/time limits, bounded batch size, structured logs without customer PII, and an explicit kill switch.

## Next implementation sequence

- Add and test the tenant-scoped claim/lease repository using this metadata.
- Add a narrowly authenticated worker entry point and signed per-tenant dispatch envelope.
- Implement only allowlisted, non-outbound workflow steps first.
- Add lease-expiry, retry, duplicate-claim, stale-token, and cross-tenant isolation tests.
- Enable dispatch only after the migration is applied and required environment configuration is verified.

No database migration is applied by this repository change. Production activation requires a separately reviewed migration and worker configuration.
