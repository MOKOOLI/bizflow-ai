-- Normalized order facts enable conservative, auditable revenue reporting.
CREATE TABLE IF NOT EXISTS commerce_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  store_connection_id uuid NOT NULL,
  customer_id uuid,
  source_event_id uuid,
  external_order_id text NOT NULL,
  order_status text NOT NULL DEFAULT 'unknown',
  currency char(3),
  total_amount numeric(14,2),
  subtotal_amount numeric(14,2),
  tax_amount numeric(14,2),
  shipping_amount numeric(14,2),
  discount_amount numeric(14,2),
  placed_at timestamptz,
  source_updated_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (store_connection_id, organization_id)
    REFERENCES store_connections(id, organization_id) ON DELETE CASCADE,
  FOREIGN KEY (customer_id, organization_id)
    REFERENCES customers(id, organization_id) ON DELETE SET NULL (customer_id),
  FOREIGN KEY (source_event_id, organization_id)
    REFERENCES commerce_events(id, organization_id) ON DELETE SET NULL (source_event_id),
  UNIQUE (organization_id, store_connection_id, external_order_id),
  UNIQUE (id, organization_id)
);
CREATE INDEX IF NOT EXISTS commerce_orders_org_placed_idx
  ON commerce_orders (organization_id, placed_at DESC);
CREATE INDEX IF NOT EXISTS commerce_orders_customer_idx
  ON commerce_orders (organization_id, customer_id, placed_at DESC);
ALTER TABLE commerce_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE commerce_orders FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON commerce_orders
  USING (
    organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND (
      current_setting('app.webhook', true) = 'true'
      OR EXISTS (
        SELECT 1 FROM organization_memberships m
        WHERE m.organization_id = commerce_orders.organization_id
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
        WHERE m.organization_id = commerce_orders.organization_id
          AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid
      )
    )
  );
