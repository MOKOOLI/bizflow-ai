-- Connect the existing trusted event-ingress approval flow to the durable
-- workflow step ledger. This records completed preparation and the human gate;
-- it does not activate a worker or dispatch any customer-facing action.

-- Normalize the reserved abandoned-checkout workflow to the exact supported v1
-- definition. Older storefront integrations created an incomplete definition.
UPDATE workflows
SET trigger_type = 'commerce.checkout_abandoned',
    definition = '{
  "schema_version": 1,
  "approval_required": true,
  "outbound_enabled": false,
  "attribution_window_hours": 72,
  "steps": [
    {"key":"prepare_recovery_draft","type":"prepare_recovery_draft"},
    {"key":"request_human_approval","type":"request_human_approval"}
  ]
}'::jsonb,
    version = version + 1,
    updated_at = now()
WHERE workflow_key = 'abandoned_checkout_recovery'
  AND (
    trigger_type IS DISTINCT FROM 'commerce.checkout_abandoned'
    OR jsonb_typeof(definition) IS DISTINCT FROM 'object'
    OR CASE
      WHEN jsonb_typeof(definition) = 'object'
        THEN (SELECT count(*) FROM jsonb_object_keys(definition)) <> 5
      ELSE true
    END
    OR definition->>'schema_version' IS DISTINCT FROM '1'
    OR definition->>'approval_required' IS DISTINCT FROM 'true'
    OR definition->>'outbound_enabled' IS DISTINCT FROM 'false'
    OR definition->'steps' IS DISTINCT FROM '[
      {"key":"prepare_recovery_draft","type":"prepare_recovery_draft"},
      {"key":"request_human_approval","type":"request_human_approval"}
    ]'::jsonb
    OR CASE
      WHEN definition->>'attribution_window_hours' ~ '^[0-9]+$'
        THEN (definition->>'attribution_window_hours')::integer NOT BETWEEN 1 AND 720
      ELSE true
    END
  );

-- Trusted, signature-verified webhook transactions may record only the
-- workflow step ledger for their already-scoped organization. They do not gain
-- worker access or permissions on customer, opportunity, approval, or audit data.
DROP POLICY IF EXISTS tenant_isolation ON workflow_execution_steps;
CREATE POLICY tenant_isolation ON workflow_execution_steps
  USING (
    organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND (
      current_setting('app.worker', true) = 'true'
      OR current_setting('app.webhook', true) = 'true'
      OR EXISTS (
        SELECT 1 FROM organization_memberships m
        WHERE m.organization_id = workflow_execution_steps.organization_id
          AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid
      )
    )
  )
  WITH CHECK (
    organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND (
      current_setting('app.worker', true) = 'true'
      OR current_setting('app.webhook', true) = 'true'
      OR EXISTS (
        SELECT 1 FROM organization_memberships m
        WHERE m.organization_id = workflow_execution_steps.organization_id
          AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid
      )
    )
  );

-- Backfill the already-prepared first step for every still-valid pending or
-- approved approval. The message itself remains in the opportunity record.
INSERT INTO workflow_execution_steps (
  organization_id, workflow_execution_id, step_key, step_type, idempotency_key,
  status, attempt_count, input_snapshot, result_snapshot, started_at, finished_at
)
SELECT
  ar.organization_id,
  ar.workflow_execution_id,
  'prepare_recovery_draft',
  'prepare_recovery_draft',
  'recovery:' || ar.workflow_execution_id::text || ':prepare_recovery_draft',
  'succeeded',
  1,
  jsonb_build_object('opportunity_id', opportunity.id),
  jsonb_build_object(
    'draft_version', opportunity.draft_version,
    'draft_hash', ar.action_payload->>'draft_hash',
    'prepared_by', 'trusted_event_ingress',
    'outbound_enabled', false
  ),
  COALESCE(execution.started_at, ar.requested_at),
  ar.requested_at
FROM approval_requests ar
INNER JOIN revenue_opportunities opportunity
  ON opportunity.id::text = ar.action_payload->>'opportunity_id'
 AND opportunity.organization_id = ar.organization_id
INNER JOIN workflow_executions execution
  ON execution.id = ar.workflow_execution_id
 AND execution.organization_id = ar.organization_id
INNER JOIN workflows workflow
  ON workflow.id = execution.workflow_id
 AND workflow.organization_id = execution.organization_id
WHERE ar.action_type = 'review_recovery_draft'
  AND ar.status IN ('pending', 'approved')
  AND opportunity.draft_message IS NOT NULL
  AND ar.action_payload->>'message' = opportunity.draft_message
  AND ar.action_payload->>'draft_version' = opportunity.draft_version::text
  AND ar.action_payload->>'draft_hash' =
    encode(digest(opportunity.draft_message, 'sha256'), 'hex')
  AND workflow.workflow_key = 'abandoned_checkout_recovery'
  AND workflow.trigger_type = 'commerce.checkout_abandoned'
ON CONFLICT (organization_id, workflow_execution_id, step_key) DO NOTHING;

-- Backfill the approval gate as waiting_approval or succeeded according to the
-- immutable human decision already stored on the approval request.
INSERT INTO workflow_execution_steps (
  organization_id, workflow_execution_id, step_key, step_type, idempotency_key,
  status, attempt_count, input_snapshot, result_snapshot, started_at, finished_at
)
SELECT
  ar.organization_id,
  ar.workflow_execution_id,
  'request_human_approval',
  'request_human_approval',
  'recovery:' || ar.workflow_execution_id::text || ':request_human_approval',
  CASE WHEN ar.status = 'approved' THEN 'succeeded' ELSE 'waiting_approval' END,
  CASE WHEN ar.status = 'approved' THEN 1 ELSE 0 END,
  jsonb_build_object(
    'approval_id', ar.id,
    'opportunity_id', opportunity.id,
    'draft_version', opportunity.draft_version,
    'draft_hash', ar.action_payload->>'draft_hash'
  ),
  CASE WHEN ar.status = 'approved' THEN jsonb_build_object(
    'approval_id', ar.id,
    'decision', 'approved',
    'draft_version', opportunity.draft_version,
    'outbound_enabled', false
  ) ELSE NULL END,
  ar.requested_at,
  CASE WHEN ar.status = 'approved' THEN COALESCE(ar.decided_at, now()) ELSE NULL END
FROM approval_requests ar
INNER JOIN revenue_opportunities opportunity
  ON opportunity.id::text = ar.action_payload->>'opportunity_id'
 AND opportunity.organization_id = ar.organization_id
INNER JOIN workflow_executions execution
  ON execution.id = ar.workflow_execution_id
 AND execution.organization_id = ar.organization_id
INNER JOIN workflows workflow
  ON workflow.id = execution.workflow_id
 AND workflow.organization_id = execution.organization_id
WHERE ar.action_type = 'review_recovery_draft'
  AND ar.status IN ('pending', 'approved')
  AND opportunity.draft_message IS NOT NULL
  AND ar.action_payload->>'message' = opportunity.draft_message
  AND ar.action_payload->>'draft_version' = opportunity.draft_version::text
  AND ar.action_payload->>'draft_hash' =
    encode(digest(opportunity.draft_message, 'sha256'), 'hex')
  AND workflow.workflow_key = 'abandoned_checkout_recovery'
  AND workflow.trigger_type = 'commerce.checkout_abandoned'
ON CONFLICT (organization_id, workflow_execution_id, step_key) DO NOTHING;

-- Ensure historical approved requests have the matching terminal execution
-- state and a privacy-safe result snapshot.
UPDATE workflow_executions execution
SET status = 'succeeded',
    finished_at = COALESCE(execution.finished_at, approval.decided_at, now()),
    result_snapshot = COALESCE(execution.result_snapshot, '{}'::jsonb) ||
      jsonb_build_object(
        'approval_id', approval.id,
        'draft_version', opportunity.draft_version,
        'outbound_enabled', false
      )
FROM approval_requests approval
INNER JOIN revenue_opportunities opportunity
  ON opportunity.id::text = approval.action_payload->>'opportunity_id'
 AND opportunity.organization_id = approval.organization_id
WHERE execution.id = approval.workflow_execution_id
  AND execution.organization_id = approval.organization_id
  AND approval.action_type = 'review_recovery_draft'
  AND approval.status = 'approved'
  AND opportunity.draft_message IS NOT NULL
  AND approval.action_payload->>'message' = opportunity.draft_message
  AND approval.action_payload->>'draft_version' = opportunity.draft_version::text
  AND approval.action_payload->>'draft_hash' =
    encode(digest(opportunity.draft_message, 'sha256'), 'hex')
  AND execution.status = 'waiting_approval';

COMMENT ON TABLE workflow_execution_steps IS
  'Durable per-step ledger. Abandoned-checkout event ingress records preparation and the human approval gate; no outbound delivery is implied.';
