-- Durable, tenant-scoped contact suppression. An active suppression always
-- overrides a historical marketing-consent flag for the selected channel.
CREATE TABLE IF NOT EXISTS customer_contact_suppressions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  customer_id uuid NOT NULL,
  channel text NOT NULL CHECK (channel IN ('email', 'sms', 'whatsapp')),
  reason text NOT NULL DEFAULT 'user_requested'
    CHECK (reason IN ('user_requested', 'complaint', 'hard_bounce', 'operator', 'regulatory')),
  source text NOT NULL DEFAULT 'workspace',
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  lifted_at timestamptz,
  lifted_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  FOREIGN KEY (customer_id, organization_id)
    REFERENCES customers(id, organization_id) ON DELETE CASCADE,
  CHECK (lifted_at IS NULL OR lifted_at >= created_at)
);

CREATE UNIQUE INDEX IF NOT EXISTS customer_contact_suppressions_active_uq
  ON customer_contact_suppressions (organization_id, customer_id, channel)
  WHERE lifted_at IS NULL;

CREATE INDEX IF NOT EXISTS customer_contact_suppressions_lookup_idx
  ON customer_contact_suppressions (organization_id, customer_id, channel, created_at DESC);

ALTER TABLE customer_contact_suppressions ENABLE ROW LEVEL SECURITY;
ALTER TABLE customer_contact_suppressions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON customer_contact_suppressions
  USING (
    organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND (
      current_setting('app.webhook', true) = 'true'
      OR EXISTS (
        SELECT 1 FROM organization_memberships m
        WHERE m.organization_id = customer_contact_suppressions.organization_id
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
        WHERE m.organization_id = customer_contact_suppressions.organization_id
          AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid
      )
    )
  );
