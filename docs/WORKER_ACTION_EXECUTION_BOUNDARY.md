# Worker action-execution boundary

Status: proposed architecture; documentation only  
Applies to: workflow worker, recovery-draft preparation, human approval, and any future outbound delivery

## Decision

Keep the current worker as a state-management service. Do not turn the existing worker database context into a general-purpose application context. Any future action executor must be introduced as a separately reviewed capability with its own narrow data contract, authorization boundary, idempotency model, and kill switch.

This document does not authorize worker activation, secret configuration, database migration, production deployment, customer contact, or provider integration.

## Current verified boundary

The current implementation supports tenant-scoped workflow and execution state, execution leases, step-ledger transitions, and read-only dry-run inspection. The workflow-definition validator accepts only schema version 1, the commerce.checkout_abandoned trigger, and the ordered steps prepare_recovery_draft then request_human_approval. It requires approval_required=true and outbound_enabled=false.

The withWorker transaction context sets the organization and worker session settings. Its documented RLS scope is limited to workflows, workflow_executions, and workflow_execution_steps. Worker endpoints manage leases and ledger state; they do not execute either step, call external providers, or contact customers.

The current worker HTTP routes validate one shared BIZFLOW_WORKER_SECRET and accept an organization identifier in the route. They now additionally require BIZFLOW_WORKER_ALLOWED_ORGANIZATIONS, a comma-separated list of valid organization UUIDs. Missing or malformed scope configuration fails closed with a service-unavailable response; an organization outside the list is forbidden before the database context is opened. The shared secret authenticates the worker process, while the allowlist limits that process to an explicit tenant set. It is not a separate credential per tenant: every holder of the shared secret can act within the configured set. For deployments that require isolation between worker processes, use distinct credentials and separately scoped deployments. No allowlist or secret is configured by this change; the worker remains inactive unless operators configure both deliberately.

The dry-run endpoint is an inspection tool. Its review_ready or next_step output is not permission to execute a step and must not be interpreted as a dispatch instruction.

## Non-negotiable invariants

1. **Tenant isolation:** every capability is bound to the organization on the locked execution row and to the authenticated worker identity's allowed-organization scope. Never trust an organization, customer, order, or approval identifier supplied only by a worker request.
2. **Least privilege:** do not add customer, commerce-event, order, opportunity, approval-request, consent, suppression, or audit-log table access to the generic withWorker RLS scope.
3. **No implicit execution:** a step type in a workflow definition is declarative metadata, not executable code. Unknown step types and schema versions fail closed.
4. **Lease fencing:** every state transition and any future capability grant must verify the current execution lease token and unexpired lease while holding the relevant execution lock.
5. **Human authority:** the approval step remains a human gate. A worker cannot approve its own draft, synthesize an approval decision, or skip the gate.
6. **Fresh policy checks:** any future consequential action must revalidate the current approval state and the applicable consent and suppression state at the point of action, not rely on values captured when the workflow was queued.
7. **No outbound by default:** email, SMS, WhatsApp, and other provider delivery remain disabled. A configuration value or workflow definition must never enable delivery by itself.
8. **Auditable and idempotent:** every future side effect needs a stable idempotency key, a durable audit record, bounded retries, redacted logs, and a kill switch.
9. **No side effects in dry-run:** inspection must remain read-only and must never create drafts, approval requests, outbox records, or provider calls.

## Proposed capability architecture

### Phase A — pure draft-plan compiler

Implement a deterministic, side-effect-free compiler that accepts only validated workflow definition and step-ledger state and returns a typed plan. It may identify the draft-preparation stage and human-approval gate, but it must not read customer records, write database rows, or invoke providers.

Keep this compiler separate from the dry-run HTTP handler. Reuse shared validation primitives rather than creating a second, subtly different workflow-state machine. Tests must cover unsupported actions, invalid ordering, duplicate/missing ledger rows, stale leases, and the approval gate.

### Phase B — narrowly scoped draft-input capability

The process-level organization allowlist is a prerequisite hardening step, not a draft-input capability. It does not grant access to customer or commerce data and does not change generic worker RLS.

Before draft preparation can read business data, define the exact minimum input contract. Prefer a server-owned, tenant-checked database projection or narrowly scoped database capability over broad table grants.

A future database function or projection must:
- derive the organization and workflow execution from the locked, authorized execution record;
- validate the current lease and expected step transition in the same transaction;
- return only fields strictly necessary to prepare a recovery draft;
- exclude direct contact channels and unnecessary personal data;
- enforce tenant ownership in the database, not only in application code;
- use a fixed search path and a non-privileged owner if a SECURITY DEFINER function is selected;
- grant execution only to the dedicated capability role, not the generic worker or browser role;
- be covered by PostgreSQL integration tests for cross-tenant access, missing records, expired leases, and privilege denial.

Do not widen generic worker RLS to achieve this phase. If the minimum data contract cannot be enforced safely, keep draft preparation non-executable.

### Phase C — human approval handoff

Create or expose an approval request only through an application-owned, tenant-authorized operation. The request must be tied to the exact draft version and workflow execution. The worker may record that the workflow reached the approval gate, but it cannot decide the outcome.

Approval must be explicit, attributable to an authorized human, timestamped, and immutable or versioned. Any change to the draft after approval invalidates that approval and requires a new decision.

### Phase D — outbound delivery (separate future project)

Outbound delivery is not part of the current worker roadmap until separately approved. If later authorized, use a transactional outbox and a separate dispatcher identity. Immediately before enqueue and again before provider delivery, revalidate:
- the exact approved draft version and approval state;
- current customer consent for the specific channel and purpose;
- current suppression, unsubscribe, and do-not-contact state;
- tenant ownership and applicable policy;
- idempotency and provider delivery constraints.

The dispatcher must support a global and tenant-level kill switch, bounded rate limits, timeouts, retry policy, provider idempotency, and auditable delivery outcomes. No provider request should occur inside a database transaction.

## Required test matrix before any action executor

| Area | Required negative test |
|---|---|
| Tenant identity | A worker identity cannot claim or inspect an organization outside its explicit allowlist |
| Tenant isolation | Organization A cannot obtain or mutate organization B execution or draft inputs |
| Capability scope | Generic worker cannot read customer, order, commerce-event, approval, consent, suppression, or audit tables |
| Lease fencing | Expired or replaced lease cannot obtain inputs or perform a transition |
| Workflow validation | Unknown schema, trigger, step type, key, order, or extra property is rejected |
| Approval | Missing, pending, stale, or mismatched approval blocks consequential action |
| Consent | Missing, revoked, expired, or channel-mismatched consent blocks contact |
| Suppression | Unsubscribe or suppression added after queueing blocks contact |
| Idempotency | Replayed action does not create a second draft, approval, or delivery |
| Kill switch | Disabled executor and dispatcher perform no side effects |
| Observability | Failures are auditable without logging secrets or unnecessary personal data |
| Dry-run | Repeated inspection produces no database writes or provider calls |

## Activation checklist

No action executor may be enabled until all of the following are independently verified:

- reviewed implementation and threat model for the exact capability;
- tenant-bound worker identity or explicit worker-to-organization authorization mapping;
- dedicated least-privilege database role or equivalent database-enforced capability;
- PostgreSQL RLS and privilege integration tests, including cross-tenant denial;
- lease fencing and idempotency tests under concurrency and crash recovery;
- human approval and draft-version binding;
- fresh consent and suppression checks for any future customer contact;
- redacted audit events, bounded retries, and operator kill switches;
- non-production verification with no customer contact;
- explicit operator approval for production changes.

Repository documentation or a merged pull request does not mean migrations have been applied, secrets configured, a worker deployed, or production execution enabled.
