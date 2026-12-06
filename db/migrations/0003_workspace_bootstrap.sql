-- Allow a verified server-side onboarding transaction to create an
-- organization and its first owner membership atomically.
ALTER TABLE app_users
  ADD COLUMN IF NOT EXISTS primary_organization_id uuid
  REFERENCES organizations(id) ON DELETE SET NULL;

DROP POLICY IF EXISTS tenant_isolation ON organization_memberships;
CREATE POLICY tenant_isolation ON organization_memberships
  USING (
    organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND user_id = nullif(current_setting('app.user_id', true), '')::uuid
  )
  WITH CHECK (
    organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND (
      user_id = nullif(current_setting('app.user_id', true), '')::uuid
      OR current_setting('app.bootstrap', true) = 'true'
    )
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
    AND (
      current_setting('app.bootstrap', true) = 'true'
      OR EXISTS (
        SELECT 1 FROM organization_memberships m
        WHERE m.organization_id = id
          AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid
      )
    )
  );
