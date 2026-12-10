#!/usr/bin/env bash
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL must point to the ephemeral CI PostgreSQL database}"

organization_id='20000000-0000-4000-8000-000000000001'
execution_id='80000000-0000-4000-8000-000000000003'
step_id='a0000000-0000-4000-8000-000000000004'
lease_token='d0000000-0000-4000-8000-000000000003'
tmp_dir="$(mktemp -d)"
lock_marker="$tmp_dir/execution-locked"
export LOCK_MARKER="$lock_marker"
first_log="$tmp_dir/first-worker.log"

cleanup() {
  if [[ -n "${first_pid:-}" ]]; then
    kill "$first_pid" 2>/dev/null || true
    wait "$first_pid" 2>/dev/null || true
  fi
  rm -rf "$tmp_dir"
}
trap cleanup EXIT

# Start from a pending step under the same valid execution lease used by both workers.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 \
  -v org="$organization_id" -v execution="$execution_id" -v step="$step_id" <<'SQL'
UPDATE workflow_execution_steps
SET status = 'pending', attempt_count = 0, lease_token = NULL,
    started_at = NULL, finished_at = NULL
WHERE organization_id = :'org'
  AND workflow_execution_id = :'execution'
  AND id = :'step';
SQL

# Worker A acquires the execution fence first and deliberately holds it briefly.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 \
  -v org="$organization_id" -v execution="$execution_id" \
  -v step="$step_id" -v lease="$lease_token" >"$first_log" 2>&1 <<'SQL' &
BEGIN;
SELECT id FROM workflow_executions
WHERE organization_id = :'org' AND id = :'execution'
  AND status = 'running' AND lease_token = :'lease'
  AND lease_expires_at > now()
FOR UPDATE;
\! touch "$LOCK_MARKER"
SELECT pg_sleep(2);
SELECT id FROM workflow_execution_steps
WHERE organization_id = :'org' AND workflow_execution_id = :'execution'
  AND id = :'step'
FOR UPDATE;
UPDATE workflow_execution_steps
SET status = 'running', attempt_count = attempt_count + 1,
    lease_token = :'lease', started_at = now(), finished_at = NULL
WHERE organization_id = :'org' AND workflow_execution_id = :'execution'
  AND id = :'step' AND attempt_count < max_attempts
  AND status IN ('pending', 'failed', 'running')
  AND (status <> 'running' OR lease_token IS DISTINCT FROM :'lease')
RETURNING id;
COMMIT;
SQL
first_pid=$!

# Do not launch worker B until A has definitely acquired the execution row lock.
for _ in $(seq 1 100); do
  [[ -f "$lock_marker" ]] && break
  kill -0 "$first_pid" 2>/dev/null || {
    cat "$first_log"
    echo "first worker exited before acquiring the execution lock" >&2
    exit 1
  }
  sleep 0.05
done
[[ -f "$lock_marker" ]] || {
  echo "timed out waiting for first worker to acquire the execution lock" >&2
  exit 1
}

# Worker B uses the same execution and lease. It must wait, then observe A's
# committed running state and affect zero rows rather than incrementing attempts.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 \
  -v org="$organization_id" -v execution="$execution_id" \
  -v step="$step_id" -v lease="$lease_token" <<'SQL'
BEGIN;
SELECT id FROM workflow_executions
WHERE organization_id = :'org' AND id = :'execution'
  AND status = 'running' AND lease_token = :'lease'
  AND lease_expires_at > now()
FOR UPDATE;
SELECT id FROM workflow_execution_steps
WHERE organization_id = :'org' AND workflow_execution_id = :'execution'
  AND id = :'step'
FOR UPDATE;
DO $assert_duplicate_start$
DECLARE changed integer;
BEGIN
  UPDATE workflow_execution_steps
  SET status = 'running', attempt_count = attempt_count + 1,
      lease_token = 'd0000000-0000-4000-8000-000000000003', started_at = now(), finished_at = NULL
  WHERE organization_id = '20000000-0000-4000-8000-000000000001'
    AND workflow_execution_id = '80000000-0000-4000-8000-000000000003'
    AND id = 'a0000000-0000-4000-8000-000000000004'
    AND attempt_count < max_attempts
    AND status IN ('pending', 'failed', 'running')
    AND (status <> 'running' OR lease_token IS DISTINCT FROM 'd0000000-0000-4000-8000-000000000003');
  GET DIAGNOSTICS changed = ROW_COUNT;
  IF changed <> 0 THEN
    RAISE EXCEPTION 'second concurrent worker also started the same step';
  END IF;
END
$assert_duplicate_start$;
COMMIT;
SQL

wait "$first_pid"
first_pid=""

# Exactly one worker may consume an attempt and own the step lease.
psql "$DATABASE_URL" -v ON_ERROR_STOP=1 \
  -v org="$organization_id" -v execution="$execution_id" \
  -v step="$step_id" -v lease="$lease_token" <<'SQL'
DO $assert_single_winner$
DECLARE current_attempts integer; current_status text; current_lease uuid;
BEGIN
  SELECT attempt_count, status, lease_token
  INTO current_attempts, current_status, current_lease
  FROM workflow_execution_steps
  WHERE organization_id = '20000000-0000-4000-8000-000000000001' AND workflow_execution_id = '80000000-0000-4000-8000-000000000003'
    AND id = 'a0000000-0000-4000-8000-000000000004';

  IF current_attempts <> 1 OR current_status <> 'running'
     OR current_lease <> 'd0000000-0000-4000-8000-000000000003'::uuid THEN
    RAISE EXCEPTION 'concurrent start invariant failed: attempts=%, status=%, lease=%',
      current_attempts, current_status, current_lease;
  END IF;
END
$assert_single_winner$;
SQL

echo "PASS: two concurrent PostgreSQL sessions produced exactly one step start."
