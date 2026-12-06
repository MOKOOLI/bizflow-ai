-- Public storefront tracking credentials and tenant-scoped rate limiting.
ALTER TABLE store_connections
  ADD COLUMN IF NOT EXISTS tracking_token_hash text,
  ADD COLUMN IF NOT EXISTS allowed_origins text[] NOT NULL DEFAULT '{}';
CREATE UNIQUE INDEX IF NOT EXISTS store_connections_tracking_token_hash_uq
  ON store_connections (tracking_token_hash)
  WHERE tracking_token_hash IS NOT NULL;
CREATE TABLE IF NOT EXISTS storefront_tracking_rate_limits (
  store_connection_id uuid NOT NULL REFERENCES store_connections(id) ON DELETE CASCADE,
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  window_started_at timestamptz NOT NULL,
  request_count integer NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  PRIMARY KEY (store_connection_id, window_started_at),
  FOREIGN KEY (store_connection_id, organization_id) REFERENCES store_connections(id, organization_id) ON DELETE CASCADE
);
ALTER TABLE storefront_tracking_rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE storefront_tracking_rate_limits FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON storefront_tracking_rate_limits
  USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND current_setting('app.webhook', true) = 'true')
  WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND current_setting('app.webhook', true) = 'true');