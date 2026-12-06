-- Manually measured business outcomes for completed action plans.
CREATE TABLE IF NOT EXISTS revenue_outcomes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  action_plan_id uuid NOT NULL,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  period_start date NOT NULL,
  period_end date NOT NULL,
  currency char(3) NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  revenue_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (revenue_amount >= 0),
  savings_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (savings_amount >= 0),
  cost_amount numeric(14,2) NOT NULL DEFAULT 0 CHECK (cost_amount >= 0),
  evidence_note text CHECK (evidence_note IS NULL OR char_length(evidence_note) <= 1200),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (period_end >= period_start),
  FOREIGN KEY (action_plan_id, organization_id)
    REFERENCES business_action_plans(id, organization_id) ON DELETE CASCADE,
  UNIQUE (action_plan_id, organization_id, period_start, period_end)
);

CREATE INDEX IF NOT EXISTS revenue_outcomes_org_period_idx
  ON revenue_outcomes (organization_id, period_end DESC, created_at DESC);

ALTER TABLE revenue_outcomes ENABLE ROW LEVEL SECURITY;
ALTER TABLE revenue_outcomes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON revenue_outcomes
  USING (
    organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM organization_memberships m
      WHERE m.organization_id = revenue_outcomes.organization_id
        AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid
    )
  )
  WITH CHECK (
    organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM organization_memberships m
      WHERE m.organization_id = revenue_outcomes.organization_id
        AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid
    )
  );
