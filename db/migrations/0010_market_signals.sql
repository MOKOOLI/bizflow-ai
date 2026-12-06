-- Source-backed market signals collected from active workspace watchlists.
CREATE TABLE IF NOT EXISTS market_signals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  watchlist_id uuid,
  matched_term text NOT NULL CHECK (char_length(matched_term) BETWEEN 3 AND 120),
  title text NOT NULL CHECK (char_length(title) BETWEEN 1 AND 500),
  canonical_url text NOT NULL CHECK (char_length(canonical_url) BETWEEN 12 AND 2048),
  publisher text NOT NULL DEFAULT 'Unknown publisher',
  source text NOT NULL DEFAULT 'GDELT',
  language text,
  source_country text,
  source_seen_at text,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  relevance_score smallint NOT NULL DEFAULT 0 CHECK (relevance_score BETWEEN 0 AND 100),
  impact text NOT NULL DEFAULT 'low' CHECK (impact IN ('low', 'medium', 'high')),
  scoring_reasons jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (watchlist_id, organization_id)
    REFERENCES market_watchlists(id, organization_id) ON DELETE SET NULL (watchlist_id),
  UNIQUE (id, organization_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS market_signals_org_url_uq
  ON market_signals (organization_id, canonical_url);
CREATE INDEX IF NOT EXISTS market_signals_org_score_idx
  ON market_signals (organization_id, relevance_score DESC, last_seen_at DESC);
CREATE INDEX IF NOT EXISTS market_signals_org_last_seen_idx
  ON market_signals (organization_id, last_seen_at DESC);

ALTER TABLE market_signals ENABLE ROW LEVEL SECURITY;
ALTER TABLE market_signals FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON market_signals
  USING (
    organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM organization_memberships m
      WHERE m.organization_id = market_signals.organization_id
        AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid
    )
  )
  WITH CHECK (
    organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM organization_memberships m
      WHERE m.organization_id = market_signals.organization_id
        AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid
    )
  );


-- A workspace-wide cooldown prevents repeated manual refreshes from overloading
-- the upstream provider or exhausting serverless execution time.
CREATE TABLE IF NOT EXISTS market_signal_refreshes (
  organization_id uuid PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  last_started_at timestamptz NOT NULL DEFAULT now(),
  started_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE market_signal_refreshes ENABLE ROW LEVEL SECURITY;
ALTER TABLE market_signal_refreshes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON market_signal_refreshes
  USING (
    organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM organization_memberships m
      WHERE m.organization_id = market_signal_refreshes.organization_id
        AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid
    )
  )
  WITH CHECK (
    organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND EXISTS (
      SELECT 1 FROM organization_memberships m
      WHERE m.organization_id = market_signal_refreshes.organization_id
        AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid
    )
  );
