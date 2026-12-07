-- Durable lease metadata for a future tenant-scoped workflow worker.
-- This migration does not enable dispatch or send customer communications.
ALTER TABLE workflow_executions
  ADD COLUMN IF NOT EXISTS lease_token uuid,
  ADD COLUMN IF NOT EXISTS lease_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_attempt_at timestamptz,
  ADD COLUMN IF NOT EXISTS max_attempts smallint NOT NULL DEFAULT 5;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'workflow_executions_lease_pair_check'
      AND conrelid = 'workflow_executions'::regclass
  ) THEN
    ALTER TABLE workflow_executions
      ADD CONSTRAINT workflow_executions_lease_pair_check
      CHECK ((lease_token IS NULL) = (lease_expires_at IS NULL));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'workflow_executions_max_attempts_check'
      AND conrelid = 'workflow_executions'::regclass
  ) THEN
    ALTER TABLE workflow_executions
      ADD CONSTRAINT workflow_executions_max_attempts_check
      CHECK (max_attempts BETWEEN 1 AND 10);
  END IF;
END $$;

-- Tenant-first indexes support bounded queue claims without a cross-tenant scan.
CREATE INDEX IF NOT EXISTS workflow_executions_due_queue_idx
  ON workflow_executions (organization_id, scheduled_at, created_at)
  WHERE status IN ('queued', 'failed');

CREATE INDEX IF NOT EXISTS workflow_executions_expired_lease_idx
  ON workflow_executions (organization_id, lease_expires_at)
  WHERE status = 'running' AND lease_expires_at IS NOT NULL;
