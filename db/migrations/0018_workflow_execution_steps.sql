-- Durable, tenant-scoped ledger for individual workflow steps.
-- Apply after 0017_worker_rls_scope.sql. This migration does not enable
-- dispatch or execute any customer-facing action.

CREATE TABLE IF NOT EXISTS workflow_execution_steps (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  workflow_execution_id uuid NOT NULL,
  step_key text NOT NULL CHECK (length(step_key) BETWEEN 1 AND 120),
  step_type text NOT NULL CHECK (length(step_type) BETWEEN 1 AND 80),
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 1 AND 240),
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'running', 'waiting_approval', 'succeeded', 'failed', 'skipped', 'cancelled')),
  attempt_count integer NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  input_snapshot jsonb NOT NULL DEFAULT '{}'::jsonb,
  result_snapshot jsonb,
  error_code text,
  error_message text,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (workflow_execution_id, organization_id)
    REFERENCES workflow_executions(id, organization_id) ON DELETE CASCADE,
  UNIQUE (id, organization_id),
  UNIQUE (organization_id, workflow_execution_id, step_key),
  UNIQUE (organization_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS workflow_execution_steps_execution_idx
  ON workflow_execution_steps (organization_id, workflow_execution_id, created_at);

CREATE INDEX IF NOT EXISTS workflow_execution_steps_pending_idx
  ON workflow_execution_steps (organization_id, created_at)
  WHERE status IN ('pending', 'failed');

ALTER TABLE workflow_execution_steps ENABLE ROW LEVEL SECURITY;
ALTER TABLE workflow_execution_steps FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON workflow_execution_steps
  USING (
    organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND (
      current_setting('app.worker', true) = 'true'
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
      OR EXISTS (
        SELECT 1 FROM organization_memberships m
        WHERE m.organization_id = workflow_execution_steps.organization_id
          AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid
      )
    )
  );
