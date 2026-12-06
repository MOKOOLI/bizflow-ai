-- Opportunity tracking for explicit abandoned-checkout signals.
CREATE TABLE revenue_opportunities (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  store_connection_id uuid NOT NULL,
  customer_id uuid,
  source_event_id uuid NOT NULL,
  external_checkout_id text,
  opportunity_type text NOT NULL DEFAULT 'abandoned_checkout',
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'consent_required', 'approval_pending', 'approved_not_sent', 'recovered', 'expired', 'dismissed')),
  currency char(3),
  estimated_value numeric(18,4),
  draft_message text,
  attribution_window_hours integer NOT NULL DEFAULT 72 CHECK (attribution_window_hours BETWEEN 1 AND 720),
  opened_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT (now() + interval '72 hours'),
  recovered_order_id uuid,
  recovered_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (store_connection_id, organization_id) REFERENCES store_connections(id, organization_id) ON DELETE CASCADE,
  FOREIGN KEY (customer_id, organization_id) REFERENCES customers(id, organization_id) ON DELETE SET NULL (customer_id),
  FOREIGN KEY (source_event_id, organization_id) REFERENCES commerce_events(id, organization_id) ON DELETE CASCADE,
  FOREIGN KEY (recovered_order_id, organization_id) REFERENCES commerce_orders(id, organization_id) ON DELETE SET NULL (recovered_order_id),
  UNIQUE (source_event_id),
  UNIQUE (id, organization_id)
);
CREATE INDEX revenue_opportunities_org_status_idx ON revenue_opportunities (organization_id, status, opened_at DESC);
CREATE INDEX revenue_opportunities_customer_idx ON revenue_opportunities (organization_id, customer_id, opened_at DESC);
ALTER TABLE revenue_opportunities ENABLE ROW LEVEL SECURITY;
ALTER TABLE revenue_opportunities FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON revenue_opportunities
  USING (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id = revenue_opportunities.organization_id AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid))
  WITH CHECK (organization_id = nullif(current_setting('app.organization_id', true), '')::uuid
    AND EXISTS (SELECT 1 FROM organization_memberships m WHERE m.organization_id = revenue_opportunities.organization_id AND m.user_id = nullif(current_setting('app.user_id', true), '')::uuid));