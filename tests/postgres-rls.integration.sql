-- Run after all migrations in an ephemeral PostgreSQL database.
CREATE ROLE bizflow_test_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO bizflow_test_app;
GRANT EXECUTE ON FUNCTION public.get_worker_recovery_draft_input(uuid, uuid, uuid) TO bizflow_test_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO bizflow_test_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO bizflow_test_app;

INSERT INTO app_users (id, auth_subject) VALUES
('10000000-0000-4000-8000-000000000001','ci-a'),
('10000000-0000-4000-8000-000000000002','ci-b');
INSERT INTO organizations (id,name,slug) VALUES
('20000000-0000-4000-8000-000000000001','Tenant A','ci-a'),
('20000000-0000-4000-8000-000000000002','Tenant B','ci-b');
INSERT INTO organization_memberships (id,organization_id,user_id,role) VALUES
('30000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','10000000-0000-4000-8000-000000000001','owner'),
('30000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000002','10000000-0000-4000-8000-000000000002','owner');
INSERT INTO store_connections (id,organization_id,provider,display_name,status) VALUES
('40000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','woocommerce','Store A','active'),
('40000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000002','woocommerce','Store B','active');
INSERT INTO customers (id,organization_id,store_connection_id,email_normalized) VALUES
('50000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','a@example.test'),
('50000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000002','40000000-0000-4000-8000-000000000002','b@example.test');
INSERT INTO commerce_events (id,organization_id,store_connection_id,customer_id,provider_event_id,event_type,occurred_at) VALUES
('60000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001','event-a','checkout.abandoned',now()),
('60000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000002','40000000-0000-4000-8000-000000000002','50000000-0000-4000-8000-000000000002','event-b','checkout.abandoned',now());
INSERT INTO workflows (id,organization_id,name,workflow_key,trigger_type,status,definition) VALUES
('70000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','Recovery A','ci-a','commerce.checkout_abandoned','active','{"schema_version":1,"approval_required":true,"outbound_enabled":false,"attribution_window_hours":72,"steps":[{"key":"prepare_recovery_draft","type":"prepare_recovery_draft"},{"key":"request_human_approval","type":"request_human_approval"}]}'),
('70000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000002','Recovery B','ci-b','commerce.checkout_abandoned','active','{"schema_version":1,"approval_required":true,"outbound_enabled":false,"attribution_window_hours":72,"steps":[{"key":"prepare_recovery_draft","type":"prepare_recovery_draft"},{"key":"request_human_approval","type":"request_human_approval"}]}');
INSERT INTO workflow_executions (id,organization_id,workflow_id,customer_id,source_event_id,idempotency_key,status) VALUES
('80000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','70000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001','exec-a','running'),
('80000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000002','70000000-0000-4000-8000-000000000002','50000000-0000-4000-8000-000000000002','60000000-0000-4000-8000-000000000002','exec-b','running');
INSERT INTO workflow_execution_steps (id,organization_id,workflow_execution_id,step_key,step_type,idempotency_key,status) VALUES
('a0000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000001','prepare_recovery_draft','prepare_recovery_draft','step-a','pending'),
('a0000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000002','80000000-0000-4000-8000-000000000002','prepare_recovery_draft','prepare_recovery_draft','step-b','pending');

-- Give Tenant B a fully valid running lease so the capability test proves
-- the database allowlist, rather than an unrelated stale/pending condition,
-- is what prevents a cross-tenant projection.
UPDATE workflow_executions
SET lease_token = 'd0000000-0000-4000-8000-000000000002',
    lease_expires_at = now() + interval '5 minutes'
WHERE id = '80000000-0000-4000-8000-000000000002';
UPDATE workflow_execution_steps
SET status = 'running', attempt_count = 1,
    lease_token = 'd0000000-0000-4000-8000-000000000002'
WHERE id = 'a0000000-0000-4000-8000-000000000002';


INSERT INTO commerce_orders (id,organization_id,store_connection_id,customer_id,external_order_id,order_status,currency,total_amount) VALUES
('61000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001','order-a','processing','EUR',10),
('61000000-0000-4000-8000-000000000002','20000000-0000-4000-8000-000000000002','40000000-0000-4000-8000-000000000002','50000000-0000-4000-8000-000000000002','order-b','processing','EUR',20);
INSERT INTO revenue_opportunities (id,organization_id,store_connection_id,customer_id,source_event_id,external_checkout_id,status,draft_message) VALUES
('b0000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','40000000-0000-4000-8000-000000000001','50000000-0000-4000-8000-000000000001','60000000-0000-4000-8000-000000000001','checkout-a','open','Initial fixture draft');
DO $draft_version_guard$
DECLARE current_version integer;
BEGIN
  BEGIN
    UPDATE revenue_opportunities
    SET draft_message = 'Mutation without version increment'
    WHERE id = 'b0000000-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'draft mutation without version increment unexpectedly succeeded';
  EXCEPTION WHEN check_violation THEN NULL;
  END;

  UPDATE revenue_opportunities
  SET draft_message = 'Versioned fixture draft', draft_version = draft_version + 1
  WHERE id = 'b0000000-0000-4000-8000-000000000001'
  RETURNING draft_version INTO current_version;
  IF current_version <> 2 THEN RAISE EXCEPTION 'draft version did not increment'; END IF;

  BEGIN
    UPDATE revenue_opportunities
    SET draft_version = 1
    WHERE id = 'b0000000-0000-4000-8000-000000000001';
    RAISE EXCEPTION 'draft version rollback unexpectedly succeeded';
  EXCEPTION WHEN check_violation THEN NULL;
  END;
END
$draft_version_guard$;
INSERT INTO approval_requests (id,organization_id,workflow_execution_id,action_type,action_payload) VALUES
('c0000000-0000-4000-8000-000000000001','20000000-0000-4000-8000-000000000001','80000000-0000-4000-8000-000000000001','review_recovery_draft','{"opportunity_id":"b0000000-0000-4000-8000-000000000001"}');

-- A separate live lease is reserved for the read-only draft-input capability test.
UPDATE customers
SET marketing_consent = 'granted', consent_recorded_at = now()
WHERE id = '50000000-0000-4000-8000-000000000001';
UPDATE revenue_opportunities
SET currency = 'EUR', estimated_value = 89.90, expires_at = now() + interval '2 days'
WHERE id = 'b0000000-0000-4000-8000-000000000001';
INSERT INTO workflow_executions
  (id, organization_id, workflow_id, customer_id, source_event_id, idempotency_key,
   status, lease_token, lease_expires_at)
VALUES
  ('80000000-0000-4000-8000-000000000003',
   '20000000-0000-4000-8000-000000000001',
   '70000000-0000-4000-8000-000000000001',
   '50000000-0000-4000-8000-000000000001',
   '60000000-0000-4000-8000-000000000001',
   'draft-input-test', 'running',
   'd0000000-0000-4000-8000-000000000003', now() + interval '5 minutes');
INSERT INTO workflow_execution_steps
  (id, organization_id, workflow_execution_id, step_key, step_type,
   idempotency_key, status, attempt_count, lease_token)
VALUES
  ('a0000000-0000-4000-8000-000000000004',
   '20000000-0000-4000-8000-000000000001',
   '80000000-0000-4000-8000-000000000003',
   'prepare_recovery_draft', 'prepare_recovery_draft',
   'draft-input-step', 'running', 1,
   'd0000000-0000-4000-8000-000000000003');


-- The database must reject a second step identity/idempotency key even if
-- application-level initialization is retried concurrently.
DO $idempotency$
BEGIN
  BEGIN
    INSERT INTO workflow_execution_steps
      (organization_id, workflow_execution_id, step_key, step_type, idempotency_key, status)
    VALUES
      ('20000000-0000-4000-8000-000000000001',
       '80000000-0000-4000-8000-000000000001',
       'duplicate_step_identity',
       'prepare_recovery_draft',
       'step-a',
       'pending');
    RAISE EXCEPTION 'duplicate tenant idempotency key unexpectedly succeeded';
  EXCEPTION WHEN unique_violation THEN
    NULL;
  END;
END $idempotency$;

-- A duplicate start under the same live lease must not increment the attempt
-- or re-enter an already-running step. This exercises the idempotent UPDATE fence.
DO $duplicate_step_start$
DECLARE n integer;
BEGIN
 UPDATE workflow_execution_steps
 SET status = 'running', attempt_count = attempt_count + 1,
     lease_token = 'd0000000-0000-4000-8000-000000000003'
 WHERE organization_id = '20000000-0000-4000-8000-000000000001'
   AND workflow_execution_id = '80000000-0000-4000-8000-000000000003'
   AND id = 'a0000000-0000-4000-8000-000000000004'
   AND status IN ('pending', 'failed', 'running')
   AND (status <> 'running' OR lease_token IS DISTINCT FROM 'd0000000-0000-4000-8000-000000000003');
 GET DIAGNOSTICS n = ROW_COUNT;
 IF n <> 0 THEN RAISE EXCEPTION 'duplicate start under the same lease was accepted'; END IF;
END $duplicate_step_start$;

-- Simulate a worker crash: the first step succeeded, while the approval step
-- remained running under an expired execution lease.
UPDATE workflow_executions
SET status = 'running', attempt_count = 1,
    lease_token = 'd0000000-0000-4000-8000-000000000001',
    lease_expires_at = now() - interval '1 minute'
WHERE organization_id = '20000000-0000-4000-8000-000000000001'
  AND id = '80000000-0000-4000-8000-000000000001';
UPDATE workflow_execution_steps
SET status = 'succeeded', attempt_count = 1,
    started_at = now() - interval '12 minutes', finished_at = now() - interval '11 minutes'
WHERE organization_id = '20000000-0000-4000-8000-000000000001'
  AND id = 'a0000000-0000-4000-8000-000000000001';
INSERT INTO workflow_execution_steps
  (id, organization_id, workflow_execution_id, step_key, step_type,
   idempotency_key, status, attempt_count, lease_token, started_at)
VALUES
  ('a0000000-0000-4000-8000-000000000003',
   '20000000-0000-4000-8000-000000000001',
   '80000000-0000-4000-8000-000000000001',
   'request_human_approval', 'request_human_approval',
   'step-a-approval', 'running', 1,
   'd0000000-0000-4000-8000-000000000001', now() - interval '10 minutes');

-- The dedicated login can read only the operator-mapped tenant and only
-- the specific non-contact columns needed by the projection.
INSERT INTO worker_private.draft_input_role_scopes (login_role, organization_id)
VALUES ('bizflow_draft_input', '20000000-0000-4000-8000-000000000001');

SET SESSION AUTHORIZATION bizflow_draft_input;
SELECT set_config('app.organization_id','20000000-0000-4000-8000-000000000001',false);
SELECT set_config('app.worker','true',false);
DO $draft_input$
DECLARE
  projection record;
  n integer;
BEGIN
  SELECT * INTO projection
  FROM public.get_worker_recovery_draft_input(
    '20000000-0000-4000-8000-000000000001',
    '80000000-0000-4000-8000-000000000003',
    'd0000000-0000-4000-8000-000000000003'
  );
  IF NOT FOUND THEN RAISE EXCEPTION 'valid leased draft input was not returned'; END IF;
  IF projection.eligible IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'consented, open recovery opportunity should be eligible: %', projection.blockers;
  END IF;
  IF projection.store_name <> 'Store A' OR projection.currency <> 'EUR'
     OR projection.estimated_value <> 89.90 THEN
    RAISE EXCEPTION 'draft input projection fields are incorrect';
  END IF;
  IF to_jsonb(projection)::text ~* '(email|phone|full_name|email_normalized)' THEN
    RAISE EXCEPTION 'draft input projection exposed customer contact PII';
  END IF;

  BEGIN
    PERFORM 1 FROM customers;
    RAISE EXCEPTION 'draft-input login unexpectedly queried customer rows directly';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    PERFORM 1 FROM worker_private.draft_input_role_scopes;
    RAISE EXCEPTION 'draft-input login unexpectedly read its private scope registry';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    PERFORM 1 FROM organization_memberships;
    RAISE EXCEPTION 'draft-input login unexpectedly read organization memberships directly';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  BEGIN
    PERFORM email_normalized FROM customers;
    RAISE EXCEPTION 'draft-input role unexpectedly read customer email';
  EXCEPTION WHEN insufficient_privilege THEN NULL;
  END;

  SELECT count(*) INTO n FROM public.get_worker_recovery_draft_input(
    '20000000-0000-4000-8000-000000000001',
    '80000000-0000-4000-8000-000000000003',
    'd0000000-0000-4000-8000-000000000099'
  );
  IF n <> 0 THEN RAISE EXCEPTION 'stale lease unexpectedly returned draft input'; END IF;

  -- A valid caller-controlled GUC for Tenant B must still be denied:
  -- the immutable session_user is mapped only to Tenant A in the private registry.
  PERFORM set_config('app.organization_id',
    '20000000-0000-4000-8000-000000000002', false);
  SELECT count(*) INTO n FROM public.get_worker_recovery_draft_input(
    '20000000-0000-4000-8000-000000000002',
    '80000000-0000-4000-8000-000000000002',
    'd0000000-0000-4000-8000-000000000002'
  );
  IF n <> 0 THEN RAISE EXCEPTION 'database-side tenant allowlist was bypassed'; END IF;

  -- Tenant B has a live execution lease and a running step with the exact
  -- token. It must still be invisible because this login is allowlisted only
  -- for Tenant A. This specifically guards against permissive-policy OR bypass.
  SELECT count(*) INTO n FROM public.get_worker_recovery_draft_input(
    '20000000-0000-4000-8000-000000000002',
    '80000000-0000-4000-8000-000000000002',
    'd0000000-0000-4000-8000-000000000002'
  );
  IF n <> 0 THEN RAISE EXCEPTION 'live cross-tenant lease bypassed restrictive RLS fence'; END IF;

  PERFORM set_config('app.organization_id',
    '20000000-0000-4000-8000-000000000001', false);
END $draft_input$;
RESET SESSION AUTHORIZATION;

SET ROLE bizflow_test_app;
SELECT set_config('app.organization_id','20000000-0000-4000-8000-000000000001',false);
SELECT set_config('app.worker','true',false);
SELECT set_config('app.worker_draft_input','true',false);
DO $crash_recovery$
DECLARE n integer;
BEGIN
 SELECT count(*) INTO n FROM workflows; IF n <> 1 THEN RAISE EXCEPTION 'worker workflow tenant leak: %',n; END IF;
 SELECT count(*) INTO n FROM workflow_executions; IF n <> 2 THEN RAISE EXCEPTION 'worker execution tenant leak: %',n; END IF;
 SELECT count(*) INTO n FROM workflow_execution_steps; IF n <> 3 THEN RAISE EXCEPTION 'worker step tenant leak: %',n; END IF;
 SELECT count(*) INTO n FROM customers; IF n <> 0 THEN RAISE EXCEPTION 'worker can read customers'; END IF;
 SELECT count(*) INTO n FROM store_connections; IF n <> 0 THEN RAISE EXCEPTION 'worker can read stores'; END IF;
 SELECT count(*) INTO n FROM commerce_events; IF n <> 0 THEN RAISE EXCEPTION 'worker can read commerce events'; END IF;
 SELECT count(*) INTO n FROM commerce_orders; IF n <> 0 THEN RAISE EXCEPTION 'worker can read commerce orders'; END IF;
 SELECT count(*) INTO n FROM revenue_opportunities; IF n <> 0 THEN RAISE EXCEPTION 'worker can read revenue opportunities'; END IF;
 SELECT count(*) INTO n FROM approval_requests; IF n <> 0 THEN RAISE EXCEPTION 'worker can read approval requests'; END IF;
 SELECT count(*) INTO n FROM audit_logs; IF n <> 0 THEN RAISE EXCEPTION 'worker can read audit logs'; END IF;
 BEGIN
  INSERT INTO workflow_execution_steps (organization_id,workflow_execution_id,step_key,step_type,idempotency_key)
  VALUES ('20000000-0000-4000-8000-000000000002','80000000-0000-4000-8000-000000000002','cross-tenant','prepare_recovery_draft','cross-tenant');
  RAISE EXCEPTION 'cross-tenant worker insert unexpectedly succeeded';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 BEGIN
  INSERT INTO customers (organization_id,email_normalized) VALUES ('20000000-0000-4000-8000-000000000001','worker@example.test');
  RAISE EXCEPTION 'worker customer insert unexpectedly succeeded';
 EXCEPTION WHEN insufficient_privilege THEN NULL;
 END;
 -- An expired worker must not complete even when its old step token still matches.
 UPDATE workflow_execution_steps
 SET status = 'succeeded', finished_at = now(), lease_token = NULL
 WHERE organization_id = '20000000-0000-4000-8000-000000000001'
   AND workflow_execution_id = '80000000-0000-4000-8000-000000000001'
   AND id = 'a0000000-0000-4000-8000-000000000003'
   AND status = 'running'
   AND lease_token = 'd0000000-0000-4000-8000-000000000001'
   AND EXISTS (
     SELECT 1 FROM workflow_executions
     WHERE organization_id = '20000000-0000-4000-8000-000000000001'
       AND id = '80000000-0000-4000-8000-000000000001'
       AND status = 'running'
       AND lease_token = 'd0000000-0000-4000-8000-000000000001'
       AND lease_expires_at > now()
   );
 GET DIAGNOSTICS n = ROW_COUNT;
 IF n <> 0 THEN RAISE EXCEPTION 'expired worker completed a step'; END IF;
 -- A replacement worker reclaims only the expired execution and receives a new fence.
 UPDATE workflow_executions
 SET attempt_count = attempt_count + 1,
     lease_token = 'd0000000-0000-4000-8000-000000000002',
     lease_expires_at = now() + interval '5 minutes',
     last_attempt_at = now()
 WHERE organization_id = '20000000-0000-4000-8000-000000000001'
   AND id = '80000000-0000-4000-8000-000000000001'
   AND status = 'running' AND lease_expires_at <= now();
 GET DIAGNOSTICS n = ROW_COUNT;
 IF n <> 1 THEN RAISE EXCEPTION 'expired execution was not reclaimed'; END IF;
 -- A completed step must remain completed; recovery must not replay it.
 UPDATE workflow_execution_steps
 SET status = 'running', attempt_count = attempt_count + 1,
     lease_token = 'd0000000-0000-4000-8000-000000000002'
 WHERE organization_id = '20000000-0000-4000-8000-000000000001'
   AND workflow_execution_id = '80000000-0000-4000-8000-000000000001'
   AND id = 'a0000000-0000-4000-8000-000000000001'
   AND status IN ('pending', 'failed', 'running');
 GET DIAGNOSTICS n = ROW_COUNT;
 IF n <> 0 THEN RAISE EXCEPTION 'successful step was replayed after crash'; END IF;
 -- The unfinished step is transferred to the new lease and its attempt is advanced.
 UPDATE workflow_execution_steps
 SET attempt_count = attempt_count + 1,
     lease_token = 'd0000000-0000-4000-8000-000000000002',
     started_at = now(), finished_at = NULL
 WHERE organization_id = '20000000-0000-4000-8000-000000000001'
   AND workflow_execution_id = '80000000-0000-4000-8000-000000000001'
   AND id = 'a0000000-0000-4000-8000-000000000003'
   AND status = 'running'
   AND lease_token IS DISTINCT FROM 'd0000000-0000-4000-8000-000000000002'
   AND attempt_count < max_attempts;
 GET DIAGNOSTICS n = ROW_COUNT;
 IF n <> 1 THEN RAISE EXCEPTION 'unfinished step was not recovered'; END IF;
 -- A stale worker cannot complete a step after the execution has been reclaimed.
 UPDATE workflow_execution_steps
 SET status = 'succeeded'
 WHERE organization_id = '20000000-0000-4000-8000-000000000001'
   AND workflow_execution_id = '80000000-0000-4000-8000-000000000001'
   AND id = 'a0000000-0000-4000-8000-000000000003'
   AND status = 'running'
   AND lease_token = 'd0000000-0000-4000-8000-000000000001';
 GET DIAGNOSTICS n = ROW_COUNT;
 IF n <> 0 THEN RAISE EXCEPTION 'stale worker completed a recovered step'; END IF;
 -- The current lease can complete the recovered step.
 UPDATE workflow_execution_steps
 SET status = 'succeeded', finished_at = now(), lease_token = NULL
 WHERE organization_id = '20000000-0000-4000-8000-000000000001'
   AND workflow_execution_id = '80000000-0000-4000-8000-000000000001'
   AND id = 'a0000000-0000-4000-8000-000000000003'
   AND status = 'running'
   AND lease_token = 'd0000000-0000-4000-8000-000000000002';
 GET DIAGNOSTICS n = ROW_COUNT;
 IF n <> 1 THEN RAISE EXCEPTION 'current worker could not complete recovered step'; END IF;
END $crash_recovery$;

SELECT set_config('app.worker','false',false);
SELECT set_config('app.webhook','true',false);
DO $webhook_step_scope$
DECLARE n integer;
BEGIN
 INSERT INTO workflow_execution_steps
   (organization_id, workflow_execution_id, step_key, step_type, idempotency_key, status, input_snapshot)
 VALUES
   ('20000000-0000-4000-8000-000000000001',
    '80000000-0000-4000-8000-000000000001',
    'webhook_scope_probe', 'prepare_recovery_draft',
    'webhook-step-scope-probe', 'pending', '{}'::jsonb);
 GET DIAGNOSTICS n = ROW_COUNT;
 IF n <> 1 THEN RAISE EXCEPTION 'trusted webhook could not insert a tenant-scoped step'; END IF;

 SELECT count(*) INTO n FROM workflow_execution_steps;
 IF n <> 0 THEN RAISE EXCEPTION 'webhook gained read access to worker step ledger'; END IF;
END $webhook_step_scope$;
DO $webhook_scope_counts$
DECLARE n integer;
BEGIN
 SELECT count(*) INTO n FROM store_connections; IF n <> 1 THEN RAISE EXCEPTION 'webhook store scope failed: %',n; END IF;
 SELECT count(*) INTO n FROM customers; IF n <> 1 THEN RAISE EXCEPTION 'webhook customer scope failed: %',n; END IF;
 SELECT count(*) INTO n FROM commerce_events; IF n <> 1 THEN RAISE EXCEPTION 'webhook event scope failed: %',n; END IF;
 SELECT count(*) INTO n FROM commerce_orders; IF n <> 1 THEN RAISE EXCEPTION 'webhook order scope failed: %',n; END IF;
 SELECT count(*) INTO n FROM revenue_opportunities; IF n <> 1 THEN RAISE EXCEPTION 'webhook opportunity scope failed: %',n; END IF;
 SELECT count(*) INTO n FROM approval_requests; IF n <> 1 THEN RAISE EXCEPTION 'webhook approval scope failed: %',n; END IF;
 SELECT count(*) INTO n FROM audit_logs; IF n <> 0 THEN RAISE EXCEPTION 'webhook can read audit logs'; END IF;
END $webhook_scope_counts$;

SELECT set_config('app.webhook','false',false);
SELECT set_config('app.user_id','10000000-0000-4000-8000-000000000001',false);
DO $member_scope_check$
DECLARE n integer;
BEGIN
 SELECT count(*) INTO n FROM customers; IF n <> 1 THEN RAISE EXCEPTION 'member customer tenant scope failed: %',n; END IF;
 SELECT count(*) INTO n FROM workflows; IF n <> 1 THEN RAISE EXCEPTION 'member workflow tenant scope failed: %',n; END IF;
 DELETE FROM workflow_execution_steps WHERE idempotency_key = 'webhook-step-scope-probe';
END $member_scope_check$;
RESET ROLE;
