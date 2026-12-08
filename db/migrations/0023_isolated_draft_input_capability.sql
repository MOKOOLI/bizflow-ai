-- Isolate recovery draft-input reads behind a dedicated database login and
-- a database-enforced organization allowlist. The capability role must be
-- provisioned by the database operator before this migration is applied.
DO $role_check$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'bizflow_draft_input') THEN
    RAISE EXCEPTION 'Create the dedicated bizflow_draft_input database role before applying migration 0023';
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

-- The private scope data and its SECURITY DEFINER helper are owned by a
-- dedicated NOLOGIN role, not by the application or migration login.
CREATE SCHEMA IF NOT EXISTS worker_private AUTHORIZATION bizflow_draft_input_owner;
ALTER SCHEMA worker_private OWNER TO bizflow_draft_input_owner;
REVOKE ALL ON SCHEMA worker_private FROM PUBLIC;
GRANT USAGE ON SCHEMA worker_private TO bizflow_draft_input;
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
GRANT EXECUTE ON FUNCTION worker_private.worker_draft_input_scope_allows(uuid) TO bizflow_draft_input;
COMMENT ON TABLE worker_private.draft_input_role_scopes IS
  'Operator-managed database-side allowlist for dedicated draft-input login roles; not readable or writable by capability logins.';
RESET ROLE;
GRANT USAGE ON SCHEMA worker_private TO CURRENT_USER;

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
      'CREATE POLICY draft_input_capability_scope ON public.%I FOR SELECT TO bizflow_draft_input USING (
        organization_id = nullif(current_setting(''app.organization_id'', true), '''')::uuid
        AND current_setting(''app.worker'', true) = ''true''
        AND worker_private.worker_draft_input_scope_allows(organization_id)
      )',
      table_name
    );
  END LOOP;
END
$capability_policies$;

-- The dedicated login gets only the columns needed to evaluate eligibility and
-- construct the non-PII projection. No writes, contact fields, orders,
-- approvals, audit rows, or broad table-level SELECT are granted.
REVOKE ALL ON
  public.workflows,
  public.workflow_executions,
  public.workflow_execution_steps,
  public.customers,
  public.commerce_events,
  public.revenue_opportunities,
  public.store_connections,
  public.customer_contact_suppressions
FROM bizflow_draft_input;

GRANT SELECT (id, organization_id, status, trigger_type, definition)
  ON public.workflows TO bizflow_draft_input;
GRANT SELECT (id, organization_id, workflow_id, source_event_id, customer_id,
              status, lease_token, lease_expires_at)
  ON public.workflow_executions TO bizflow_draft_input;
GRANT SELECT (organization_id, workflow_execution_id, step_key, step_type,
              status, lease_token, attempt_count, max_attempts)
  ON public.workflow_execution_steps TO bizflow_draft_input;
GRANT SELECT (id, organization_id, marketing_consent)
  ON public.customers TO bizflow_draft_input;
GRANT SELECT (id, organization_id, event_type, occurred_at, store_connection_id)
  ON public.commerce_events TO bizflow_draft_input;
GRANT SELECT (id, organization_id, status, expires_at, source_event_id,
              store_connection_id, customer_id, currency, estimated_value)
  ON public.revenue_opportunities TO bizflow_draft_input;
GRANT SELECT (id, organization_id, display_name)
  ON public.store_connections TO bizflow_draft_input;
GRANT SELECT (organization_id, customer_id, lifted_at)
  ON public.customer_contact_suppressions TO bizflow_draft_input;

GRANT EXECUTE ON FUNCTION public.get_worker_recovery_draft_input(uuid, uuid, uuid)
  TO bizflow_draft_input;
