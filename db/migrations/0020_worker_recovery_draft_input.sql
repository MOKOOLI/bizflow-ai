-- Expose a minimal, read-only recovery-draft context through one fenced function.
-- The worker still has no direct RLS access to customers, commerce, opportunities,
-- stores, or suppression records. This function returns no customer contact PII.

CREATE OR REPLACE FUNCTION public.get_worker_recovery_draft_input(
  p_organization_id uuid,
  p_execution_id uuid,
  p_lease_token uuid
)
RETURNS TABLE (
  eligible boolean,
  blockers text[],
  opportunity_id uuid,
  store_name text,
  currency char(3),
  estimated_value numeric,
  checkout_abandoned_at timestamptz,
  expires_at timestamptz
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF current_setting('app.worker', true) IS DISTINCT FROM 'true'
     OR nullif(current_setting('app.organization_id', true), '')::uuid
        IS DISTINCT FROM p_organization_id THEN
    RAISE EXCEPTION 'Worker draft-input context is not authorized'
      USING ERRCODE = '42501';
  END IF;

  RETURN QUERY
  SELECT
    (
      opp.id IS NOT NULL
      AND opp.status = 'open'
      AND opp.expires_at > now()
      AND ce.id IS NOT NULL
      AND ce.event_type ILIKE '%abandoned%'
      AND cust.id IS NOT NULL
      AND cust.marketing_consent = 'granted'
      AND NOT EXISTS (
        SELECT 1
        FROM public.customer_contact_suppressions suppression
        WHERE suppression.organization_id = p_organization_id
          AND suppression.customer_id = cust.id
          AND suppression.lifted_at IS NULL
      )
    ) AS eligible,
    array_remove(ARRAY[
      CASE WHEN opp.id IS NULL THEN 'opportunity_missing'::text END,
      CASE WHEN opp.id IS NOT NULL AND opp.status <> 'open' THEN 'opportunity_not_open'::text END,
      CASE WHEN opp.id IS NOT NULL AND opp.expires_at <= now() THEN 'opportunity_expired'::text END,
      CASE WHEN ce.id IS NULL OR ce.event_type NOT ILIKE '%abandoned%' THEN 'abandoned_checkout_event_missing'::text END,
      CASE WHEN cust.id IS NULL THEN 'customer_unmatched'::text END,
      CASE WHEN cust.id IS NOT NULL AND cust.marketing_consent <> 'granted' THEN 'marketing_consent_not_granted'::text END,
      CASE WHEN cust.id IS NOT NULL AND EXISTS (
        SELECT 1
        FROM public.customer_contact_suppressions suppression
        WHERE suppression.organization_id = p_organization_id
          AND suppression.customer_id = cust.id
          AND suppression.lifted_at IS NULL
      ) THEN 'customer_contact_suppressed'::text END
    ], NULL)::text[] AS blockers,
    opp.id,
    sc.display_name,
    opp.currency,
    opp.estimated_value,
    ce.occurred_at,
    opp.expires_at
  FROM public.workflow_executions execution
  INNER JOIN public.workflows workflow
    ON workflow.id = execution.workflow_id
   AND workflow.organization_id = execution.organization_id
  INNER JOIN public.workflow_execution_steps step
    ON step.workflow_execution_id = execution.id
   AND step.organization_id = execution.organization_id
   AND step.step_key = 'prepare_recovery_draft'
   AND step.step_type = 'prepare_recovery_draft'
   AND step.status = 'running'
   AND step.lease_token = p_lease_token
   AND step.attempt_count BETWEEN 1 AND step.max_attempts
  LEFT JOIN public.commerce_events ce
    ON ce.id = execution.source_event_id
   AND ce.organization_id = p_organization_id
  LEFT JOIN public.revenue_opportunities opp
    ON opp.source_event_id = execution.source_event_id
   AND opp.organization_id = p_organization_id
   AND opp.store_connection_id = ce.store_connection_id
   AND opp.customer_id IS NOT DISTINCT FROM execution.customer_id
  LEFT JOIN public.store_connections sc
    ON sc.id = opp.store_connection_id
   AND sc.organization_id = p_organization_id
  LEFT JOIN public.customers cust
    ON cust.id = opp.customer_id
   AND cust.organization_id = p_organization_id
  WHERE execution.organization_id = p_organization_id
    AND execution.id = p_execution_id
    AND execution.status = 'running'
    AND execution.lease_token = p_lease_token
    AND execution.lease_expires_at > now()
    AND workflow.status = 'active'
    AND workflow.trigger_type = 'commerce.checkout_abandoned'
    AND jsonb_typeof(workflow.definition) = 'object'
    AND jsonb_object_length(workflow.definition) = 5
    AND workflow.definition->>'schema_version' = '1'
    AND workflow.definition->>'approval_required' = 'true'
    AND workflow.definition->>'outbound_enabled' = 'false'
    AND CASE
      WHEN jsonb_typeof(workflow.definition->'steps') = 'array'
        THEN jsonb_array_length(workflow.definition->'steps')
      ELSE 0
    END = 2
    AND workflow.definition->'steps'->0 =
      '{"key":"prepare_recovery_draft","type":"prepare_recovery_draft"}'::jsonb
    AND workflow.definition->'steps'->1 =
      '{"key":"request_human_approval","type":"request_human_approval"}'::jsonb
  LIMIT 1;
END;
$$;

REVOKE ALL ON FUNCTION public.get_worker_recovery_draft_input(uuid, uuid, uuid) FROM PUBLIC;
DO $grant_worker_draft_input$
BEGIN
  EXECUTE format(
    'GRANT EXECUTE ON FUNCTION public.get_worker_recovery_draft_input(uuid, uuid, uuid) TO %I',
    current_user
  );
END
$grant_worker_draft_input$;

COMMENT ON FUNCTION public.get_worker_recovery_draft_input(uuid, uuid, uuid) IS
  'Read-only, lease-fenced recovery draft projection. Returns store/opportunity context and eligibility blockers only; never customer contact PII or an instruction to send.';
