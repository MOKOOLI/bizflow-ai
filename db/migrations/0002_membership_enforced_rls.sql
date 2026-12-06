-- Enforce membership in the RLS policy itself, not only in application helpers.
-- app.user_id must be set from a verified server-side identity in each transaction.

DROP POLICY IF EXISTS tenant_isolation ON organization_memberships;
CREATE POLICY tenant_isolation ON organization_memberships
  USING (
    organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND user_id = nullif(current_setting('app.user_id', true), '')::uuid
  )
  WITH CHECK (
    organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND user_id = nullif(current_setting('app.user_id', true), '')::uuid
  );

DROP POLICY IF EXISTS tenant_isolation ON organizations;
CREATE POLICY tenant_isolation ON organizations
  USING (
    id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM organization_memberships m
      WHERE m.organization_id = id
        AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid
    )
  )
  WITH CHECK (
    id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM organization_memberships m
      WHERE m.organization_id = id
        AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid
    )
  );

DROP POLICY IF EXISTS tenant_isolation ON store_connections;
CREATE POLICY tenant_isolation ON store_connections
  USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id = store_connections.organization_id AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid))
  WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id = store_connections.organization_id AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid));

DROP POLICY IF EXISTS tenant_isolation ON customers;
CREATE POLICY tenant_isolation ON customers
  USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id = customers.organization_id AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid))
  WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id = customers.organization_id AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid));

DROP POLICY IF EXISTS tenant_isolation ON commerce_events;
CREATE POLICY tenant_isolation ON commerce_events
  USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id = commerce_events.organization_id AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid))
  WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id = commerce_events.organization_id AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid));

DROP POLICY IF EXISTS tenant_isolation ON workflows;
CREATE POLICY tenant_isolation ON workflows
  USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id = workflows.organization_id AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid))
  WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id = workflows.organization_id AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid));

DROP POLICY IF EXISTS tenant_isolation ON workflow_executions;
CREATE POLICY tenant_isolation ON workflow_executions
  USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id = workflow_executions.organization_id AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid))
  WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id = workflow_executions.organization_id AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid));

DROP POLICY IF EXISTS tenant_isolation ON approval_requests;
CREATE POLICY tenant_isolation ON approval_requests
  USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id = approval_requests.organization_id AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid))
  WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id = approval_requests.organization_id AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid));

DROP POLICY IF EXISTS tenant_isolation ON audit_logs;
CREATE POLICY tenant_isolation ON audit_logs
  USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id = audit_logs.organization_id AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid))
  WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id = audit_logs.organization_id AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid));
