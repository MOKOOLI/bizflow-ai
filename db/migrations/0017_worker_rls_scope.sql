-- Give the internal worker a distinct RLS context instead of reusing the
-- broad signed-webhook context. Worker requests may access only workflow
-- definitions and execution records; customer, commerce, approval and audit
-- tables remain unavailable through this context.

DROP POLICY IF EXISTS tenant_isolation ON workflows;
CREATE POLICY tenant_isolation ON workflows
  USING (
    organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND (
      current_setting('app.webhook', true) = 'true'
      OR current_setting('app.worker', true) = 'true'
      OR EXISTS (
        SELECT 1 FROM organization_memberships m
        WHERE m.organization_id = workflows.organization_id
          AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid
      )
    )
  )
  WITH CHECK (
    organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND (
      current_setting('app.webhook', true) = 'true'
      OR current_setting('app.worker', true) = 'true'
      OR EXISTS (
        SELECT 1 FROM organization_memberships m
        WHERE m.organization_id = workflows.organization_id
          AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid
      )
    )
  );

DROP POLICY IF EXISTS tenant_isolation ON workflow_executions;
CREATE POLICY tenant_isolation ON workflow_executions
  USING (
    organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND (
      current_setting('app.webhook', true) = 'true'
      OR current_setting('app.worker', true) = 'true'
      OR EXISTS (
        SELECT 1 FROM organization_memberships m
        WHERE m.organization_id = workflow_executions.organization_id
          AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid
      )
    )
  )
  WITH CHECK (
    organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND (
      current_setting('app.webhook', true) = 'true'
      OR current_setting('app.worker', true) = 'true'
      OR EXISTS (
        SELECT 1 FROM organization_memberships m
        WHERE m.organization_id = workflow_executions.organization_id
          AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid
      )
    )
  );
