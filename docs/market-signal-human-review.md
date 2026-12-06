# Human review for market signals

This milestone adds a lightweight human decision layer to the saved market-signal feed.

## Review states

- `new`: newly collected signal awaiting review (database default).
- `watching`: a workspace member wants to monitor the signal.
- `dismissed`: a reviewer judged the signal not relevant for follow-up.
- `actioned`: a reviewer records that a follow-up was handled outside BizFlow.

These states are review records, not proof that a business outcome occurred. The UI does not send outreach, change prices, issue refunds, or execute external actions.

## API

`PATCH /api/market-intelligence/signals/:id`

JSON body:

```json
{ "status": "watching", "note": "Optional reviewer note" }
```

Allowed statuses: `new`, `watching`, `dismissed`, `actioned`. Notes are optional and limited to 1,000 characters. Requests require a verified session, the user's primary workspace, tenant-scoped database access, and a non-viewer membership role. Signal IDs are validated and updates are constrained to the active organization.

## Database

Apply `db/migrations/0011_market_signal_review.sql` after migrations `0009_market_watchlists.sql` and `0010_market_signals.sql`.

The migration adds review status, reviewer, timestamp, and note metadata to `market_signals`, plus an organization/status index. Existing signals default to `new`.

## Limitations

- This is manual review only; no autonomous decisions or third-party actions are performed.
- Reviewer notes are stored as plain text and displayed as text.
- A review state is a workflow annotation, not a verified opportunity, threat, or completed business action.
