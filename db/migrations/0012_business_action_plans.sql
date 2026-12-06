-- Human-reviewed action plans linked to source-backed market signals.
CREATE TABLE IF NOT EXISTS business_action_plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  signal_id uuid NOT NULL,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  title text NOT NULL CHECK (char_length(title) BETWEEN 3 AND 180),
  recommended_action text NOT NULL CHECK (char_length(recommended_action) BETWEEN 10 AND 2000),
  rationale text NOT NULL CHECK (char_length(rationale) BETWEEN 10 AND 1200),
  impact_hypothesis text CHECK (impact_hypothesis IS NULL OR char_length(impact_hypothesis) <= 600),
  status text NOT NULL DEFAULT 'proposed'
    CHECK (status IN ('proposed', 'approved', 'rejected', 'completed')),
  reviewed_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  review_note text CHECK (review_note IS NULL OR char_length(review_note) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (signal_id, organization_id)
    REFERENCES market_signals(id, organization_id) ON DELETE CASCADE,
  UNIQUE (id, organization_id)
);

CREATE INDEX IF NOT EXISTS business_action_plans_org_status_idx
  ON business_action_plans (organization_id, status, created_at DESC);

ALTER TABLE business_action_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE business_action_plans FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON business_action_plans
  USING (
    organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM organization_memberships m
      WHERE m.organization_id = business_action_plans.organization_id
        AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid
    )
  )
  WITH CHECK (
    organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM organization_memberships m
      WHERE m.organization_id = business_action_plans.organization_id
        AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid
    )
  );
