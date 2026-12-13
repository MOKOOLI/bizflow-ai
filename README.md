# BizFlow AI

**Revenue Recovery & Growth Automation for online businesses.**

BizFlow helps commerce teams respond to high-intent customers, recover abandoned buying journeys, and understand which automations create measurable business value.

## Product wedge

The first release focuses on one measurable workflow rather than a generic AI chatbot:

1. Capture a high-intent lead or abandoned checkout event.
2. Enrich it with customer and order context from a connected commerce platform.
3. Draft a timely, policy-aware follow-up.
4. Require merchant approval before sending during the pilot.
5. Record delivery, conversion, attribution window, and revenue evidence.

## Product principles

- **Evidence over vanity metrics:** distinguish attributed revenue from revenue causally proven to be incremental.
- **Human control:** approval gates for discounts, refunds, order changes, and outbound campaigns.
- **Tenant isolation:** every business record is scoped to an organization.
- **Auditable automation:** immutable event history, idempotency, retries, and clear failure states.
- **Honest data states:** demo data is visibly labelled; live metrics appear only after a real integration is connected.

## Initial stack

- Next.js App Router + TypeScript
- Tailwind CSS
- Neon Postgres (serverless driver)
- Vercel deployment target
- Provider-agnostic AI adapter (to be introduced behind a server-side interface)

## Local development

```bash
npm install
cp .env.example .env.local
npm run dev
```

Open http://localhost:3000.

The current dashboard is a product UI prototype using clearly labelled demo data. It does not claim to be connected to a store, email provider, or payment system.

## Environment

See [.env.example](.env.example). Never commit real credentials.

## Roadmap

- [x] Product foundation and demo dashboard
- [x] Initial tenant-scoped schema migration drafted (`db/migrations/0001_initial_schema.sql`)
- [ ] Provision Neon database, apply migration, and add tested server-side DB access
- [ ] Authentication and organization membership
- [x] Signed WooCommerce / generic HMAC webhook event intake
- [ ] Shopify app OAuth and app-secret webhook verification
- [ ] Canonical order/customer payload normalization
- [x] Signed webhook event ingestion with idempotent event IDs
- [ ] Canonical event processing and durable workflow execution
- [ ] Approval queue and auditable outbound actions
- [ ] Revenue attribution and usage metering
- [ ] Billing and production hardening

## Security baseline

Do not put provider secrets in browser code. Enforce organization scoping in every server-side query. Validate webhook signatures, deduplicate events, rate-limit public endpoints, and log security-sensitive actions. The current scaffold is not production-ready for real customer data until these controls and authentication are implemented and tested.

## Project collaboration

- **Project partner & collaborator:** [fatemengh79@gmail.com](mailto:fatemengh79@gmail.com)
