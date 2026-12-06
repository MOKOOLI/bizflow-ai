# Workspace market watchlists

Market watchlists let each BizFlow workspace keep a small set of companies, competitors, products, or market topics for later monitoring.

## Storage and tenancy

- Migration: `db/migrations/0009_market_watchlists.sql`.
- Every row belongs to one `organization_id`.
- PostgreSQL row-level security is enabled and forced. Both reads and writes require the transaction-local workspace and authenticated application user settings, plus a matching organization membership.
- The server derives the user and primary workspace from the authenticated session and `app_users`; the browser cannot submit an organization ID.
- Active terms are unique per workspace after normalization (trimmed, lowercased). The same topic may exist in different workspaces.
- Removing a topic deactivates it instead of deleting its audit history.

## API

All endpoints require a signed-in user with a provisioned primary workspace.

| Method | Endpoint | Behavior |
| --- | --- | --- |
| GET | `/api/market-intelligence/watchlists` | List up to 50 active topics for the current workspace. |
| POST | `/api/market-intelligence/watchlists` | Add or reactivate a topic. JSON body: `{"term":"Shopify"}`. |
| DELETE | `/api/market-intelligence/watchlists?id=<uuid>` | Deactivate a topic in the current workspace. |

Members with the `viewer` role can read the list but cannot add or remove entries. The endpoint does not accept user-supplied workspace identifiers.

## Operational note

The migration must be applied to the BizFlow Neon database before deploying the UI/API. This milestone stores watchlist terms only; it does not yet schedule searches, generate alerts, or claim that a topic is being continuously monitored. Scheduled ingestion, source-backed signal persistence, deduplication, and scoring are separate follow-up milestones.
