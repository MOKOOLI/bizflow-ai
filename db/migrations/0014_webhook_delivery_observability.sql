-- Aggregate webhook delivery diagnostics without storing request bodies,
-- customer data, source IP addresses, or signing material.
ALTER TABLE store_connections
  ADD COLUMN IF NOT EXISTS invalid_signature_count bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS duplicate_delivery_count bigint NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS last_invalid_signature_at timestamptz,
  ADD COLUMN IF NOT EXISTS last_duplicate_delivery_at timestamptz;

ALTER TABLE store_connections
  ADD CONSTRAINT store_connections_webhook_counters_nonnegative
  CHECK (invalid_signature_count >= 0 AND duplicate_delivery_count >= 0);
