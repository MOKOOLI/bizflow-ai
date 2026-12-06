# Live market signal ingestion

## First live source: GDELT DOC API

The authenticated endpoint `GET /api/market-intelligence/search?q=...` queries the public GDELT DOC API for recent news coverage relevant to a workspace user's search term.

### Response contract

- `query`: sanitized query sent upstream
- `source`: upstream provider identifier (`GDELT`)
- `retrievedAt`: UTC retrieval timestamp
- `count`: number of accepted article records
- `articles[]`: title, HTTPS URL, publisher domain, provider-supplied seen date, language, source country, and source label

### Controls

- Requires a signed-in user with an initialized primary organization.
- Search input is length-limited and stripped of control characters.
- Only HTTPS article URLs are returned.
- Provider fields are treated as untrusted input, normalized to bounded strings, and malformed JSON responses return HTTP 502.
- The upstream host is fixed in server code; callers cannot supply arbitrary URLs.
- Upstream request has an 8-second timeout and a 25-record maximum.
- Responses are private and not cached by shared intermediaries.
- No article body is copied or summarized; users are linked to the publisher.
- Treat returned articles as discovery leads, not verified claims. Validate the original source and publication date before recording a business decision.

### Limitations

This is a live discovery connector, not a complete market-monitoring system. It does not persist watchlists, schedule polling, deduplicate stories across runs, score opportunities, or generate AI summaries. Those require subsequent milestones. GDELT coverage, language classification, timestamps, and relevance ranking can vary; the provider's seen date must not be represented as the original publication date without verification.

### Manual smoke test

After deployment and authentication, request:

```http
GET /api/market-intelligence/search?q=healthcare%20AI%20automation
```

Expected: JSON with provider, retrieval timestamp, count, and article links, or a clear upstream error. Each article exposes `seenAt` rather than implying the provider timestamp is its original publication date. Unauthenticated requests should return HTTP 401.
