-- Permit verified signed commerce webhooks to normalize customers and create
-- workflow/approval/opportunity records in the tenant established by withWebhook.
DROP POLICY IF EXISTS tenant_isolation ON customers;
CREATE POLICY tenant_isolation ON customers
  USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND (current_setting('app.webhook', true) = 'true'
      OR EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id = customers.organization_id AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid)))
  WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND (current_setting('app.webhook', true) = 'true'
      OR EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id = customers.organization_id AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid)));
DROP POLICY IF EXISTS tenant_isolation ON workflows;
CREATE POLICY tenant_isolation ON workflows
  USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND (current_setting('app.webhook', true) = 'true'
      OR EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id = workflows.organization_id AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid)))
  WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND (current_setting('app.webhook', true) = 'true'
      OR EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id = workflows.organization_id AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid)));
DROP POLICY IF EXISTS tenant_isolation ON workflow_executions;
CREATE POLICY tenant_isolation ON workflow_executions
  USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND (current_setting('app.webhook', true) = 'true'
      OR EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id = workflow_executions.organization_id AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid)))
  WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND (current_setting('app.webhook', true) = 'true'
      OR EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id = workflow_executions.organization_id AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid)));
DROP POLICY IF EXISTS tenant_isolation ON approval_requests;
CREATE POLICY tenant_isolation ON approval_requests
  USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND (current_setting('app.webhook', true) = 'true'
      OR EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id = approval_requests.organization_id AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid)))
  WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND (current_setting('app.webhook', true) = 'true'
      OR EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id = approval_requests.organization_id AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid)));
DROP POLICY IF EXISTS tenant_isolation ON revenue_opportunities;
CREATE POLICY tenant_isolation ON revenue_opportunities
  USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND (current_setting('app.webhook', true) = 'true'
      OR EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id = revenue_opportunities.organization_id AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid)))
  WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND (current_setting('app.webhook', true) = 'true'
      OR EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id = revenue_opportunities.organization_id AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid)));