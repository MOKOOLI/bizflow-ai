-- Isolate recovery draft-input reads behind a dedicated database login and
-- a database-enforced organization allowlist. The capability role must be
-- provisioned by the database operator before this migration is applied.
DO $role_check$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bizflow_draft_input') THEN
    RAISE EXCEPTION 'Create the dedicated bizflow_draft_input database role before applying migration 0023';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'bizflow_draft_input' AND rolcanlogin
  ) THEN
    RAISE EXCEPTION 'bizflow_draft_input must be a LOGIN role';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'bizflow_draft_input'
      AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolbypassrls)
  ) THEN
    RAISE EXCEPTION 'bizflow_draft_input must be non-superuser, NOINHERIT, and NOBYPASSRLS with no database or role administration privileges';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_auth_members
    WHERE member = (SELECT oid FROM pg_roles WHERE rolname = 'bizflow_draft_input')
  ) THEN
    RAISE EXCEPTION 'bizflow_draft_input must not inherit membership in any other database role';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bizflow_draft_input_owner') THEN
    RAISE EXCEPTION 'Create the NOLOGIN bizflow_draft_input_owner role before applying migration 0023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_roles
    WHERE rolname = 'bizflow_draft_input_owner'
      AND (rolcanlogin OR rolsuper OR rolcreatedb OR rolcreaterole OR rolinherit OR rolbypassrls)
  ) THEN
    RAISE EXCEPTION 'bizflow_draft_input_owner must be NOLOGIN, non-superuser, NOINHERIT, and NOBYPASSRLS';
  END IF;
END
$role_check$;

-- Keep the dedicated LOGIN role isolated from future tables created by the
-- application/migration owner. Without this, a prior ALTER DEFAULT PRIVILEGES
-- grant can silently give the capability login SELECT on newly created tables.
-- Revoke both global and schema-specific defaults. A per-schema REVOKE
-- cannot cancel a privilege granted by the role's global default privileges.
ALTER DEFAULT PRIVILEGES FOR ROLE bizflow_owner
  REVOKE SELECT ON TABLES FROM bizflow_draft_input;
ALTER DEFAULT PRIVILEGES FOR ROLE bizflow_owner IN SCHEMA public
  REVOKE SELECT ON TABLES FROM bizflow_draft_input;

-- The private scope data and its SECURITY DEFINER helper are owned by a
-- dedicated NOLOGIN role, not by the application or migration login.
CREATE SCHEMA IF NOT EXISTS worker_private AUTHORIZATION bizflow_draft_input_owner;
ALTER SCHEMA worker_private OWNER TO bizflow_draft_input_owner;
REVOKE ALL ON SCHEMA worker_private FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO bizflow_draft_input;
GRANT USAGE ON SCHEMA public TO bizflow_draft_input_owner;
GRANT REFERENCES (id) ON public.organizations TO bizflow_draft_input_owner;

SET ROLE bizflow_draft_input_owner;
CREATE TABLE IF NOT EXISTS worker_private.draft_input_role_scopes (
  login_role name NOT NULL,
  organization_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (login_role, organization_id)
);
ALTER TABLE worker_private.draft_input_role_scopes OWNER TO bizflow_draft_input_owner;
REVOKE ALL ON worker_private.draft_input_role_scopes FROM PUBLIC, bizflow_draft_input;

-- This helper is the only way the capability login can learn its database-side
-- tenant scope. session_user is fixed at authentication and cannot be changed
-- by SET ROLE or a caller-controlled GUC.
CREATE OR REPLACE FUNCTION worker_private.worker_draft_input_scope_allows(p_organization_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, worker_private
AS $scope$
  SELECT EXISTS (
    SELECT 1
    FROM worker_private.draft_input_role_scopes scope
    WHERE scope.login_role = session_user
      AND scope.organization_id = p_organization_id
  );
$scope$;
REVOKE ALL ON FUNCTION worker_private.worker_draft_input_scope_allows(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION worker_private.worker_draft_input_scope_allows(uuid) TO bizflow_draft_input_owner;
COMMENT ON TABLE worker_private.draft_input_role_scopes IS
  'Operator-managed database-side allowlist for dedicated draft-input login roles; not readable or writable by capability logins.';
GRANT USAGE ON SCHEMA worker_private TO SESSION_USER;
RESET ROLE;

-- Remove the earlier GUC-only capability. A process using the ordinary
-- application connection can no longer turn this policy on by setting a flag.
DROP POLICY IF EXISTS worker_draft_input_read ON public.customers;
DROP POLICY IF EXISTS worker_draft_input_read ON public.commerce_events;
DROP POLICY IF EXISTS worker_draft_input_read ON public.revenue_opportunities;
DROP POLICY IF EXISTS worker_draft_input_read ON public.store_connections;
DROP POLICY IF EXISTS worker_draft_input_read ON public.customer_contact_suppressions;

DO $capability_policies$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'workflows',
    'workflow_executions',
    'workflow_execution_steps',
    'customers',
    'commerce_events',
    'revenue_opportunities',
    'store_connections',
    'customer_contact_suppressions'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS draft_input_capability_scope ON public.%I', table_name);
    EXECUTE format(
      'CREATE POLICY draft_input_capability_scope ON public.%I FOR SELECT TO bizflow_draft_input_owner USING (
        organization_id = nullif(current_setting(''app.organization_id'', true), '''')::uuid
        AND current_setting(''app.worker'', true) = ''true''
        AND worker_private.worker_draft_input_scope_allows(organization_id)
      )',
      table_name
    );
  END LOOP;
END
$capability_policies$;

-- RLS policies are permissive by default and are OR-combined. The legacy
-- worker tenant policies on workflows, executions, and step ledger accept
-- app.worker=true; keep that path from bypassing this capability allowlist.
-- This restrictive policy is AND-combined with every permissive policy.
DO $capability_policy_fences$
DECLARE table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'workflows',
    'workflow_executions',
    'workflow_execution_steps',
    'customers',
    'commerce_events',
    'revenue_opportunities',
    'store_connections',
    'customer_contact_suppressions'
  ]
  LOOP
    EXECUTE format('DROP POLICY IF EXISTS draft_input_capability_fence ON public.%I', table_name);
    EXECUTE format(
      'CREATE POLICY draft_input_capability_fence ON public.%I AS RESTRICTIVE FOR SELECT TO bizflow_draft_input_owner USING (
        organization_id = nullif(current_setting(''app.organization_id'', true), '''')::uuid
        AND current_setting(''app.worker'', true) = ''true''
        AND worker_private.worker_draft_input_scope_allows(organization_id)
      )',
      table_name
    );
  END LOOP;
END
$capability_policy_fences$;

-- The NOLOGIN function owner gets only the columns needed by the projection.
-- The LOGIN capability receives no direct table privileges.
REVOKE ALL ON
  public.workflows,
  public.workflow_executions,
  public.workflow_execution_steps,
  public.customers,
  public.commerce_events,
  public.revenue_opportunities,
  public.store_connections,
  public.customer_contact_suppressions
FROM bizflow_draft_input, bizflow_draft_input_owner;

GRANT SELECT (id, organization_id, status, trigger_type, definition)
  ON public.workflows TO bizflow_draft_input_owner;
GRANT SELECT (id, organization_id, workflow_id, source_event_id, customer_id,
              status, lease_token, lease_expires_at)
  ON public.workflow_executions TO bizflow_draft_input_owner;
GRANT SELECT (organization_id, workflow_execution_id, step_key, step_type,
              status, lease_token, attempt_count, max_attempts)
  ON public.workflow_execution_steps TO bizflow_draft_input_owner;
GRANT SELECT (id, organization_id, marketing_consent)
  ON public.customers TO bizflow_draft_input_owner;
GRANT SELECT (id, organization_id, event_type, occurred_at, store_connection_id)
  ON public.commerce_events TO bizflow_draft_input_owner;
GRANT SELECT (id, organization_id, status, expires_at, source_event_id,
              store_connection_id, customer_id, currency, estimated_value)
  ON public.revenue_opportunities TO bizflow_draft_input_owner;
GRANT SELECT (id, organization_id, display_name)
  ON public.store_connections TO bizflow_draft_input_owner;
GRANT SELECT (organization_id, customer_id, lifted_at)
  ON public.customer_contact_suppressions TO bizflow_draft_input_owner;
-- Existing permissive tenant policies reference membership rows. The capability
-- owner needs these two columns so PostgreSQL can evaluate those policies;
-- the membership table's own RLS still applies, and no role can read user data
-- outside the transaction's authorized context.
GRANT SELECT (organization_id, user_id)
  ON public.organization_memberships TO bizflow_draft_input_owner;

-- Execute the projection as the NOLOGIN, column-limited owner. RLS policies
-- still run, and the scope helper checks the immutable session_user login.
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
AS $worker_draft_input$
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
      AND cust.marketing_consent IS NOT DISTINCT FROM 'granted'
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
      CASE WHEN cust.id IS NOT NULL AND cust.marketing_consent IS DISTINCT FROM 'granted' THEN 'marketing_consent_not_granted'::text END,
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
    AND (SELECT count(*) FROM jsonb_object_keys(workflow.definition)) = 5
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
$worker_draft_input$;

GRANT CREATE ON SCHEMA public TO bizflow_draft_input_owner;
ALTER FUNCTION public.get_worker_recovery_draft_input(uuid, uuid, uuid)
  OWNER TO bizflow_draft_input_owner;
REVOKE CREATE ON SCHEMA public FROM bizflow_draft_input_owner;
REVOKE ALL ON FUNCTION public.get_worker_recovery_draft_input(uuid, uuid, uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_worker_recovery_draft_input(uuid, uuid, uuid) FROM CURRENT_USER;
GRANT EXECUTE ON FUNCTION public.get_worker_recovery_draft_input(uuid, uuid, uuid)
  TO bizflow_draft_input;
