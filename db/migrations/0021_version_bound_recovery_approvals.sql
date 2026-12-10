-- Bind every pending human recovery approval to the exact draft version and body.
ALTER TABLE revenue_opportunities
  ADD COLUMN IF NOT EXISTS draft_version integer NOT NULL DEFAULT 1;

DO $draft_version_constraint$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'revenue_opportunities_draft_version_check'
      AND conrelid = 'revenue_opportunities'::regclass
  ) THEN
    ALTER TABLE revenue_opportunities
      ADD CONSTRAINT revenue_opportunities_draft_version_check
      CHECK (draft_version BETWEEN 1 AND 2147483647);
  END IF;
END
$draft_version_constraint$;

-- Backfill only approvals whose stored body exactly matches the current draft.
UPDATE approval_requests ar
SET action_payload = ar.action_payload || jsonb_build_object(
  'draft_version', opportunity.draft_version,
  'draft_hash', encode(digest(opportunity.draft_message, 'sha256'), 'hex')
)
FROM revenue_opportunities opportunity
WHERE ar.organization_id = opportunity.organization_id
  AND ar.action_type = 'review_recovery_draft'
  AND ar.status IN ('pending', 'approved')
  AND ar.action_payload->>'opportunity_id' = opportunity.id::text
  AND opportunity.draft_message IS NOT NULL
  AND ar.action_payload->>'message' = opportunity.draft_message;

-- Fail closed for any pending approval that could not be tied to a verifiable draft.
WITH stale_approvals AS (
  UPDATE approval_requests ar
  SET status = 'cancelled',
      decided_at = now(),
      decision_note = 'Draft version could not be verified during approval versioning rollout.'
  WHERE ar.action_type = 'review_recovery_draft'
    AND ar.status IN ('pending', 'approved')
    AND NOT EXISTS (
      SELECT 1
      FROM revenue_opportunities opportunity
      WHERE opportunity.organization_id = ar.organization_id
        AND opportunity.id::text = ar.action_payload->>'opportunity_id'
        AND opportunity.draft_message IS NOT NULL
        AND ar.action_payload->>'message' = opportunity.draft_message
        AND ar.action_payload->>'draft_version' = opportunity.draft_version::text
        AND ar.action_payload->>'draft_hash' =
          encode(digest(opportunity.draft_message, 'sha256'), 'hex')
    )
  RETURNING ar.organization_id, ar.workflow_execution_id,
            ar.action_payload->>'opportunity_id' AS opportunity_id
),
cancelled_executions AS (
  UPDATE workflow_executions we
  SET status = 'cancelled',
      finished_at = now(),
      error_code = 'DRAFT_VERSION_UNVERIFIED',
      error_message = 'Recovery draft version could not be verified.'
  FROM stale_approvals stale
  WHERE we.id = stale.workflow_execution_id
    AND we.organization_id = stale.organization_id
    AND we.status IN ('waiting_approval', 'succeeded')
  RETURNING stale.organization_id, stale.opportunity_id
)
UPDATE revenue_opportunities opportunity
SET status = 'consent_required',
    draft_message = NULL,
    draft_version = opportunity.draft_version + 1,
    updated_at = now()
FROM stale_approvals stale
WHERE opportunity.organization_id = stale.organization_id
  AND opportunity.id::text = stale.opportunity_id
  AND opportunity.status IN ('approval_pending', 'approved_not_sent');

COMMENT ON COLUMN revenue_opportunities.draft_version IS
  'Monotonically increasing version; every change to draft_message must increment it and issue a new version-bound approval.';


-- A changed draft must advance exactly one version; no code path may silently
-- mutate an already-approved message while keeping its old approval version.
CREATE OR REPLACE FUNCTION public.enforce_recovery_draft_version()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, public
AS $recovery_draft_version$
BEGIN
  IF NEW.draft_version < OLD.draft_version THEN
    RAISE EXCEPTION 'Recovery draft version cannot move backwards'
      USING ERRCODE = '23514';
  END IF;

  IF NEW.draft_message IS DISTINCT FROM OLD.draft_message
     AND NEW.draft_version <> OLD.draft_version + 1 THEN
    RAISE EXCEPTION 'Changing a recovery draft requires exactly one version increment'
      USING ERRCODE = '23514';
  END IF;

  RETURN NEW;
END;
$recovery_draft_version$;

DROP TRIGGER IF EXISTS revenue_opportunities_draft_version_guard ON revenue_opportunities;
CREATE TRIGGER revenue_opportunities_draft_version_guard
BEFORE UPDATE OF draft_message, draft_version ON revenue_opportunities
FOR EACH ROW
EXECUTE FUNCTION public.enforce_recovery_draft_version();

-- Trigger invocation does not require callers to hold EXECUTE; keep the
-- trigger-only guard unavailable to PUBLIC and isolated worker logins.
REVOKE ALL ON FUNCTION public.enforce_recovery_draft_version() FROM PUBLIC;
