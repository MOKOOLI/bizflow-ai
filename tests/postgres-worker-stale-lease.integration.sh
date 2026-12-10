#!/usr/bin/env bash
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL must point to the ephemeral CI PostgreSQL database}"

organization_id='20000000-0000-4000-8000-000000000001'
execution_id='80000000-0000-4000-8000-000000000003'
step_id='a0000000-0000-4000-8000-000000000004'
old_lease='d0000000-0000-4000-8000-000000000003'
new_lease='d0000000-0000-4000-8000-000000000004'

# Simulate lease reclamation: the replacement worker owns both execution and step.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 \
  -v org="$organization_id" -v execution="$execution_id" \
  -v step="$step_id" -v old_lease="$old_lease" -v new_lease="$new_lease" <<'SQL'
BEGIN;
UPDATE workflow_executions
SET lease_token = :'new_lease', lease_expires_at = now() + interval '5 minutes',
    attempt_count = attempt_count + 1, last_attempt_at = now()
WHERE organization_id = :'org' AND id = :'execution'
  AND status = 'running' AND lease_token = :'old_lease'
  AND lease_expires_at > now();
UPDATE workflow_execution_steps
SET lease_token = :'new_lease', attempt_count = attempt_count + 1,
    started_at = now(), finished_at = NULL
WHERE organization_id = :'org' AND workflow_execution_id = :'execution'
  AND id = :'step' AND status = 'running' AND lease_token = :'old_lease';
COMMIT;
SQL

# This is the same execution fence used by the step-complete API. An old
# worker must fail before it can update the step, even if it still has the id.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 \
  -v org="$organization_id" -v execution="$execution_id" \
  -v step="$step_id" -v old_lease="$old_lease" -v new_lease="$new_lease" <<'SQL'
BEGIN;
DO $assert_stale_worker_rejected$
DECLARE owned_execution uuid;
BEGIN
  SELECT id INTO owned_execution
  FROM workflow_executions
  WHERE organization_id = '20000000-0000-4000-8000-000000000001'
    AND id = '80000000-0000-4000-8000-000000000003'
    AND step_key = 'prepare_recovery_draft'
    AND status = 'running'
    AND lease_token = 'd0000000-0000-4000-8000-000000000003'
    AND lease_expires_at > now()
  FOR UPDATE;

  IF FOUND THEN
    RAISE EXCEPTION 'stale worker unexpectedly retained execution ownership';
  END IF;
END
$assert_stale_worker_rejected$;

DO $assert_stale_mutations_rejected$
DECLARE affected integer; owned_execution uuid;
BEGIN
  -- Execution heartbeat must not extend a lease that has been reassigned.
  UPDATE workflow_executions
  SET lease_expires_at = now() + interval '5 minutes'
  WHERE organization_id = '20000000-0000-4000-8000-000000000001'
    AND id = '80000000-0000-4000-8000-000000000003'
    AND status = 'running'
    AND lease_token = 'd0000000-0000-4000-8000-000000000003'
    AND lease_expires_at > now();
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 0 THEN
    RAISE EXCEPTION 'stale worker unexpectedly renewed execution heartbeat';
  END IF;

  -- Execution failure must be fenced by the same live lease predicate.
  UPDATE workflow_executions
  SET status = 'failed', lease_token = NULL, lease_expires_at = NULL,
      error_code = 'TEMPORARY_FAILURE', finished_at = now()
  WHERE organization_id = '20000000-0000-4000-8000-000000000001'
    AND id = '80000000-0000-4000-8000-000000000003'
    AND status = 'running'
    AND lease_token = 'd0000000-0000-4000-8000-000000000003'
    AND lease_expires_at > now();
  GET DIAGNOSTICS affected = ROW_COUNT;
  IF affected <> 0 THEN
    RAISE EXCEPTION 'stale worker unexpectedly failed replacement execution';
  END IF;

  -- Step complete/fail endpoints first require ownership of the execution.
  SELECT id INTO owned_execution
  FROM workflow_executions
  WHERE organization_id = '20000000-0000-4000-8000-000000000001'
    AND id = '80000000-0000-4000-8000-000000000003'
    AND status = 'running'
    AND lease_token = 'd0000000-0000-4000-8000-000000000003'
    AND lease_expires_at > now()
  FOR UPDATE;

  IF FOUND THEN
    UPDATE workflow_execution_steps
    SET status = 'succeeded', finished_at = now(), lease_token = NULL
    WHERE organization_id = '20000000-0000-4000-8000-000000000001'
      AND workflow_execution_id = '80000000-0000-4000-8000-000000000003'
      AND id = 'a0000000-0000-4000-8000-000000000004'
      AND status = 'running'
      AND lease_token = 'd0000000-0000-4000-8000-000000000003';
    GET DIAGNOSTICS affected = ROW_COUNT;
    IF affected <> 1 THEN
      RAISE EXCEPTION 'unexpected stale completion path result';
    END IF;
  END IF;

  IF FOUND THEN
    RAISE EXCEPTION 'stale worker unexpectedly retained execution ownership';
  END IF;
END
$assert_stale_mutations_rejected$;

DO $assert_replacement_step_untouched$
DECLARE current_status text; current_lease uuid; current_attempts integer;
BEGIN
  SELECT status, lease_token, attempt_count
  INTO current_status, current_lease, current_attempts
  FROM workflow_execution_steps
  WHERE organization_id = '20000000-0000-4000-8000-000000000001'
    AND workflow_execution_id = '80000000-0000-4000-8000-000000000003'
    AND id = 'a0000000-0000-4000-8000-000000000004';

  IF current_status <> 'running'
     OR current_lease <> 'd0000000-0000-4000-8000-000000000004'::uuid
     OR current_attempts <> 2 THEN
    RAISE EXCEPTION 'stale worker mutated replacement step: status=%, lease=%, attempts=%',
      current_status, current_lease, current_attempts;
  END IF;
END
$assert_replacement_step_untouched$;
COMMIT;
SQL

# The replacement worker can complete with its current lease.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 \
  -v org="$organization_id" -v execution="$execution_id" \
  -v step="$step_id" -v new_lease="$new_lease" <<'SQL'
BEGIN;
SELECT id FROM workflow_executions
WHERE organization_id = :'org' AND id = :'execution'
  AND step_key = 'prepare_recovery_draft'
  AND status = 'running' AND lease_token = :'new_lease'
  AND lease_expires_at > now()
FOR UPDATE;
UPDATE workflow_execution_steps
SET status = 'succeeded', finished_at = now(), lease_token = NULL,
    updated_at = now()
WHERE organization_id = :'org' AND workflow_execution_id = :'execution'
  AND id = :'step' AND status = 'running' AND lease_token = :'new_lease';
COMMIT;
SQL

# Restore the canonical CI fixture for the independent draft-input LOGIN tests.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 \
  -v org="$organization_id" -v execution="$execution_id" \
  -v step="$step_id" -v old_lease="$old_lease" <<'SQL'
BEGIN;
UPDATE workflow_executions
SET lease_token = :'old_lease', lease_expires_at = now() + interval '5 minutes',
    attempt_count = 1
WHERE organization_id = :'org' AND id = :'execution';
UPDATE workflow_execution_steps
SET status = 'running', attempt_count = 1, lease_token = :'old_lease',
    started_at = now(), finished_at = NULL, updated_at = now()
WHERE organization_id = :'org' AND workflow_execution_id = :'execution'
  AND id = :'step';
COMMIT;
SQL

echo "PASS: stale worker was fenced after lease reassignment; replacement worker completed."
