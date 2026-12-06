-- Human review metadata for persisted market signals.
ALTER TABLE market_signals
  ADD COLUMN IF NOT EXISTS review_status text NOT NULL DEFAULT 'new'
    CHECK (review_status IN ('new', 'watching', 'dismissed', 'actioned')),
  ADD COLUMN IF NOT EXISTS reviewed_by uuid REFERENCES app_users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS review_note text
    CHECK (review_note IS NULL OR char_length(review_note) <= 1000);

CREATE INDEX IF NOT EXISTS market_signals_org_review_idx
  ON market_signals (organization_id, review_status, last_seen_at DESC);
