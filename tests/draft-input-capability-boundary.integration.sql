-- Run after tests/postgres-rls.integration.sql in the same ephemeral PostgreSQL database.
-- Verify the isolated login cannot alter its operator-managed tenant allowlist
-- or gain direct access to source tables, even though it can execute the projection.

SET SESSION AUTHORIZATION bizflow_draft_input;

DO $draft_input_role_boundary$
DECLARE
  role_record record;
  table_name text;
BEGIN
  IF session_user <> 'bizflow_draft_input' THEN
    RAISE EXCEPTION 'draft-input test is not running as the dedicated login';
  END IF;

  SELECT rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolinherit, rolbypassrls
  INTO role_record
  FROM pg_roles
  WHERE rolname = session_user;

  IF NOT FOUND OR NOT role_record.rolcanlogin OR role_record.rolsuper
     OR role_record.rolcreatedb OR role_record.rolcreaterole
     OR role_record.rolinherit OR role_record.rolbypassrls THEN
    RAISE EXCEPTION 'draft-input login does not have the expected least-privilege attributes';
  END IF;

  IF pg_has_role(session_user, 'bizflow_draft_input_owner', 'MEMBER') THEN
    RAISE EXCEPTION 'draft-input login can assume its function-owner role';
  END IF;

  IF has_schema_privilege(session_user, 'worker_private', 'USAGE') THEN
    RAISE EXCEPTION 'draft-input login can access the private scope schema directly';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_proc routine
    JOIN pg_namespace namespace ON namespace.oid = routine.pronamespace
    WHERE namespace.nspname = 'worker_private'
      AND routine.proname = 'worker_draft_input_scope_allows'
      AND pg_get_function_identity_arguments(routine.oid) = 'p_organization_id uuid'
      AND has_function_privilege(session_user, routine.oid, 'EXECUTE')
  ) THEN
    RAISE EXCEPTION 'draft-input login can execute the private tenant-scope helper directly';
  END IF;

  IF NOT has_function_privilege(
    session_user,
    'public.get_worker_recovery_draft_input(uuid,uuid,uuid)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'draft-input login cannot execute the approved projection';
  END IF;

  IF has_function_privilege(
    session_user,
    'public.enforce_recovery_draft_version()',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'draft-input login can execute the trigger-only recovery version guard';
  END IF;

  -- Keep the application-owned public function surface closed by default.
  -- Extension-owned routines are excluded because their EXECUTE grants are
  -- managed by the extension and are not part of this capability's API.
  IF EXISTS (
    SELECT 1
    FROM pg_proc routine
    JOIN pg_namespace namespace ON namespace.oid = routine.pronamespace
    WHERE namespace.nspname = 'public'
      AND routine.prokind IN ('f', 'p')
      AND routine.oid <> 'public.get_worker_recovery_draft_input(uuid,uuid,uuid)'::regprocedure
      AND NOT EXISTS (
        SELECT 1
        FROM pg_depend extension_membership
        WHERE extension_membership.classid = 'pg_proc'::regclass
          AND extension_membership.objid = routine.oid
          AND extension_membership.refclassid = 'pg_extension'::regclass
          AND extension_membership.deptype = 'e'
      )
      AND has_function_privilege(session_user, routine.oid, 'EXECUTE')
  ) THEN
    RAISE EXCEPTION 'draft-input login can execute an unapproved application function';
  END IF;

  FOREACH table_name IN ARRAY ARRAY[
    'workflows',
    'workflow_executions',
    'workflow_execution_steps',
    'customers',
    'commerce_events',
    'revenue_opportunities',
    'store_connections',
    'customer_contact_suppressions',
    'organization_memberships'
  ]
  LOOP
    IF has_table_privilege(session_user, format('public.%I', table_name), 'SELECT')
       OR has_table_privilege(session_user, format('public.%I', table_name), 'INSERT')
       OR has_table_privilege(session_user, format('public.%I', table_name), 'UPDATE')
       OR has_table_privilege(session_user, format('public.%I', table_name), 'DELETE') THEN
      RAISE EXCEPTION 'draft-input login has direct table privileges on public.%', table_name;
    END IF;
  END LOOP;

  BEGIN
    INSERT INTO worker_private.draft_input_role_scopes (login_role, organization_id)
    VALUES ('bizflow_draft_input', '20000000-0000-4000-8000-000000000002');
    RAISE EXCEPTION 'draft-input login unexpectedly modified its tenant allowlist';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  BEGIN
    UPDATE worker_private.draft_input_role_scopes
    SET organization_id = '20000000-0000-4000-8000-000000000002'
    WHERE login_role = 'bizflow_draft_input';
    RAISE EXCEPTION 'draft-input login unexpectedly updated its tenant allowlist';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  BEGIN
    DELETE FROM worker_private.draft_input_role_scopes
    WHERE login_role = 'bizflow_draft_input';
    RAISE EXCEPTION 'draft-input login unexpectedly deleted its tenant allowlist';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END
$draft_input_role_boundary$;

RESET SESSION AUTHORIZATION;

-- Verify the default-privilege guard also protects tables created after migration
-- by the same owner role that owns production application tables.
GRANT CREATE ON SCHEMA public TO bizflow_owner;
SET ROLE bizflow_owner;
CREATE TABLE public.__draft_input_future_table_probe (id integer);
RESET ROLE;
REVOKE CREATE ON SCHEMA public FROM bizflow_owner;

SET SESSION AUTHORIZATION bizflow_draft_input;
DO $future_table_privilege_boundary$
BEGIN
  IF has_table_privilege(session_user, 'public.__draft_input_future_table_probe', 'SELECT') THEN
    RAISE EXCEPTION 'draft-input login inherited SELECT on a future owner-created table';
  END IF;

  BEGIN
    PERFORM id FROM public.__draft_input_future_table_probe LIMIT 1;
    RAISE EXCEPTION 'draft-input login unexpectedly read a future owner-created table';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END
$future_table_privilege_boundary$;
RESET SESSION AUTHORIZATION;

DROP TABLE public.__draft_input_future_table_probe;
