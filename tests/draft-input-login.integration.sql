-- This test must be run through a real PostgreSQL connection authenticated
-- as bizflow_draft_input. Do not replace this with SET SESSION AUTHORIZATION.
DO $draft_input_login$
DECLARE
  table_name text;
  projection record;
BEGIN
  IF session_user <> 'bizflow_draft_input' OR current_user <> 'bizflow_draft_input' THEN
    RAISE EXCEPTION 'expected a real bizflow_draft_input login; session_user=%, current_user=%',
      session_user, current_user;
  END IF;

  IF NOT has_function_privilege(
    session_user,
    'public.get_worker_recovery_draft_input(uuid,uuid,uuid)',
    'EXECUTE'
  ) THEN
    RAISE EXCEPTION 'draft-input login cannot execute the approved projection';
  END IF;

  IF has_schema_privilege(session_user, 'worker_private', 'USAGE') THEN
    RAISE EXCEPTION 'draft-input login has direct access to worker_private';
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

  -- A real login must receive the approved tenant's eligible projection.
  PERFORM set_config('app.organization_id',
    '20000000-0000-4000-8000-000000000001', false);
  PERFORM set_config('app.worker', 'true', false);

  SELECT * INTO projection
    FROM public.get_worker_recovery_draft_input(
      '20000000-0000-4000-8000-000000000001'::uuid,
      '80000000-0000-4000-8000-000000000003'::uuid,
      'd0000000-0000-4000-8000-000000000003'::uuid
    );
  IF NOT FOUND THEN
    RAISE EXCEPTION 'real capability login could not read its allowlisted tenant projection';
  END IF;
  IF projection.eligible IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'real capability login received an ineligible projection: %', projection.blockers;
  END IF;
  IF projection.store_name <> 'Store A'
     OR projection.currency <> 'EUR'
     OR projection.estimated_value <> 89.90 THEN
    RAISE EXCEPTION 'real capability login received incorrect projection fields';
  END IF;
  IF to_jsonb(projection)::text ~* '(email|phone|full_name|email_normalized)' THEN
    RAISE EXCEPTION 'real capability login projection exposed customer contact PII';
  END IF;

  -- Tenant B has a live lease and running step, but this login is allowlisted
  -- only for Tenant A. The restrictive RLS fence must return no row.
  PERFORM set_config('app.organization_id',
    '20000000-0000-4000-8000-000000000002', false);
  PERFORM *
  FROM public.get_worker_recovery_draft_input(
    '20000000-0000-4000-8000-000000000002'::uuid,
    '80000000-0000-4000-8000-000000000002'::uuid,
    'd0000000-0000-4000-8000-000000000002'::uuid
  );
  IF FOUND THEN
    RAISE EXCEPTION 'real capability login crossed into a non-allowlisted tenant';
  END IF;

  PERFORM set_config('app.organization_id', '', false);
  PERFORM set_config('app.worker', 'false', false);

  BEGIN
    PERFORM *
    FROM public.get_worker_recovery_draft_input(
      '20000000-0000-4000-8000-000000000001'::uuid,
      '80000000-0000-4000-8000-000000000001'::uuid,
      'd0000000-0000-4000-8000-000000000001'::uuid
    );
    RAISE EXCEPTION 'projection unexpectedly accepted a connection without worker context';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END
$draft_input_login$;
