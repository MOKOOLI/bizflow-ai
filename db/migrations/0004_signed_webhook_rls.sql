-- Allow signed external commerce webhooks to read their own connection
-- and append events without pretending to be an interactive user session.
DROP POLICY IF EXISTS tenant_isolation ON store_connections;
CREATE POLICY tenant_isolation ON store_connections
  USING (
    organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND (
      current_setting('app.webhook', true) = 'true'
      OR EXISTS (
        SELECT 1 FROM organization_memberships m
        WHERE m.organization_id = store_connections.organization_id
          AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid
      )
    )
  )
  WITH CHECK (
    organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND (
      current_setting('app.webhook', true) = 'true'
      OR EXISTS (
        SELECT 1 FROM organization_memberships m
        WHERE m.organization_id = store_connections.organization_id
          AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid
      )
    )
  );

DROP POLICY IF EXISTS tenant_isolation ON commerce_events;
CREATE POLICY tenant_isolation ON commerce_events
  USING (
    organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND (
      current_setting('app.webhook', true) = 'true'
      OR EXISTS (
        SELECT 1 FROM organization_memberships m
        WHERE m.organization_id = commerce_events.organization_id
          AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid
      )
    )
  )
  WITH CHECK (
    organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND (
      current_setting('app.webhook', true) = 'true'
      OR EXISTS (
        SELECT 1 FROM organization_memberships m
        WHERE m.organization_id = commerce_events.organization_id
          AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid
      )
    )
  );
