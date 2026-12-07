-- Fence each step attempt to the current execution lease and bound retries.
-- This migration does not enable worker dispatch or external actions.

ALTER TABLE workflow_execution_steps
  ADD COLUMN IF NOT EXISTS lease_token uuid,
  ADD COLUMN IF NOT EXISTS max_attempts integer NOT NULL DEFAULT 3;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'workflow_execution_steps_max_attempts_check'
      AND conrelid = 'workflow_execution_steps'::regclass
  ) THEN
    ALTER TABLE workflow_execution_steps
      ADD CONSTRAINT workflow_execution_steps_max_attempts_check
      CHECK (max_attempts BETWEEN 1 AND 10);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS workflow_execution_steps_running_lease_idx
  ON workflow_execution_steps (organization_id, workflow_execution_id, lease_token)
  WHERE status = 'running';
