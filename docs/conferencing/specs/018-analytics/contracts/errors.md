# Errors: Analytics & Reporting (feature 018)

Shared error envelope + status semantics for every analytics surface. Matches the repo-wide
envelope (the `apps/api/src/common` error-codes + the `apiError` shape the MSW layer mocks).

## Envelope

```jsonc
{
  "statusCode": 403,
  "code": "ANALYTICS_SCOPE_DENIED",
  "message": "ANALYTICS_SCOPE_DENIED",
  "correlationId": "<x-correlation-id>",
  "details": { /* optional, never content/secrets/suppressed values */ }
}
```

## Codes

| Status | Code | Meaning | New? |
|---|---|---|---|
| 403 | `PERMISSION_DENIED` | actor's role lacks `analytics:read` (or `billing:read` for revenue); guard records `access.denied` | existing |
| 403 | `ANALYTICS_SCOPE_DENIED` | a permitted role requested a scope it may not see (HOST → org-wide / another host; non-billing → revenue; cross-scope export); recorded `analytics.action_denied` | **new** (add to `error-codes.ts`) |
| 404 | `NOT_FOUND` | foreign / non-member `:orgId` (existence never confirmed via 403) | existing |
| 409 | `INVALID_DATE_RANGE` | `from > to`, malformed `YYYY-MM-DD`, or an unparseable range (Article XII — explicit, never coerced) | **new** (add to `error-codes.ts`) |

## Semantics

- **403 vs 404.** Tenant isolation returns **404** for a foreign org (no existence signal);
  authorization-within-an-org returns **403**. Default-deny: any ambiguous scope → 403, recorded.
- **No 401-only paths.** All analytics routes require an authenticated org member (the
  `@OrgScoped` guard); an unauthenticated request is the standard 401 from the auth layer.
- **Suppression is not an error.** A `< k` cohort returns **200** with `{ suppressed: true }`
  in the affected point — never a 4xx (suppression is a value state, not a failure).
- **Empty range is not an error.** A no-activity range returns **200** with empty
  `series`/`totals` (FR-006/SC-002).
- **Reads never 409 except range validation.** Reads are idempotent; the only read 409 is
  `INVALID_DATE_RANGE`. The export adds no new state-conflict codes (an export is a logged read;
  re-exporting is allowed and re-audited).
