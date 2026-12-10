-- This test must be run through a real PostgreSQL connection authenticated
-- as bizflow_draft_input. Do not replace this with SET SESSION AUTHORIZATION.
DO $draft_input_login$
DECLARE
  table_name text;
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
