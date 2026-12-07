-- Lease metadata for safe, tenant-scoped workflow dispatch.
-- This migration is intentionally additive; the worker endpoint remains unavailable
-- until the migration and BIZFLOW_WORKER_SECRET are configured in the deployment.
ALTER TABLE workflow_executions
  ADD COLUMN IF NOT EXISTS lease_token uuid,
  ADD COLUMN IF NOT EXISTS lease_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz NOT NULL DEFAULT now(),
  ADD COLUMN IF NOT EXISTS max_attempts integer NOT NULL DEFAULT 5,
  ADD COLUMN IF NOT EXISTS last_attempt_at timestamptz;

-- Older executions may already be marked running but have no lease metadata.
-- Expire those leases immediately so they can be safely reclaimed after rollout.
UPDATE workflow_executions
SET lease_expires_at = now()
WHERE status = 'running' AND lease_expires_at IS NULL;

ALTER TABLE workflow_executions
  ADD CONSTRAINT workflow_executions_max_attempts_check
  CHECK (max_attempts BETWEEN 1 AND 10);

CREATE INDEX IF NOT EXISTS workflow_executions_claim_idx
  ON workflow_executions (organization_id, next_attempt_at, scheduled_at, created_at)
  WHERE status IN ('queued', 'failed');

CREATE INDEX IF NOT EXISTS workflow_executions_expired_lease_idx
  ON workflow_executions (organization_id, lease_expires_at)
  WHERE status = 'running';

COMMENT ON COLUMN workflow_executions.lease_token IS
  'Opaque claim token; required for any future worker heartbeat or completion operation.';
COMMENT ON COLUMN workflow_executions.lease_expires_at IS
  'Expired running leases may be reclaimed by the next tenant-scoped worker claim.';
