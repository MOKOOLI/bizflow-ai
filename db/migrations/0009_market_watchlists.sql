-- Organization-scoped market watchlists.
CREATE TABLE IF NOT EXISTS market_watchlists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  term text NOT NULL CHECK (char_length(term) BETWEEN 3 AND 120),
  normalized_term text NOT NULL CHECK (char_length(normalized_term) BETWEEN 3 AND 120),
  active boolean NOT NULL DEFAULT true,
  created_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, organization_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS market_watchlists_active_term_uq
  ON market_watchlists (organization_id, normalized_term)
  WHERE active = true;
CREATE INDEX IF NOT EXISTS market_watchlists_org_created_idx
  ON market_watchlists (organization_id, created_at DESC);

ALTER TABLE market_watchlists ENABLE ROW LEVEL SECURITY;
ALTER TABLE market_watchlists FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON market_watchlists
  USING (
    organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM organization_memberships m
      WHERE m.organization_id = market_watchlists.organization_id
        AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid
    )
  )
  WITH CHECK (
    organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM organization_memberships m
      WHERE m.organization_id = market_watchlists.organization_id
        AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid
    )
  );
