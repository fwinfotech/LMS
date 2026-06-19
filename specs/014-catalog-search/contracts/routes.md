# Contracts: Catalog Search routes (`/v1`)

**Feature ID:** `014-catalog-search`

> OpenAPI 3.1, registered in the apps/api Swagger doc; `@repo/api-client` regenerated. All routes require
> a valid access token (008 `JwtAuthGuard`); the tenant is taken from the authenticated `Principal`.
> Read-only surface — no mutating routes, no `Idempotency-Key`.

## GET /v1/catalog/courses — search the published course catalogue (Built)

Tenant-scoped, paginated discovery of **published, non-deleted** courses in the actor's organization,
optionally filtered by keyword over title/description and ordered by publish recency.

**Auth:** Bearer access token (required).

**Query parameters**

| Param | Type | Required | Rules | Meaning |
|---|---|---|---|---|
| `q` | string | no | ≤ 100 chars | Keyword; matches `title` OR `description` (case-insensitive substring). Absent ⇒ all in-scope. |
| `page` | integer | no | ≥ 1 | 1-based page (defaulted via `normalizePageParams`). |
| `limit` | integer | no | 1–100 | Page size (defaulted via `normalizePageParams`). |

**200 OK**
```jsonc
{
  "items": [
    {
      "id": "uuid",
      "slug": "algebra-basics",
      "title": "Algebra Basics",
      "description": "About Algebra Basics",
      "publishedAt": "2026-06-14T10:00:00.000Z"   // ISO 8601, or null
    }
  ],
  "total": 1,        // total matches across all pages
  "page": 1,
  "limit": 50
}
```

**Errors (typed envelope, Art. X)**

| Status | Code | When |
|---|---|---|
| 401 | `unauthorized` | Missing/invalid access token. |
| 422 | `validation_error` | `q` > 100 chars, `page` < 1, `limit` outside 1–100, or non-whitelisted query field (global ValidationPipe: whitelist + forbidNonWhitelisted). |

**Guarantees**
- Tenant isolation: only courses where `tenantId = actor.tenantId` (Art. IV).
- Visibility: only `lifecycleState = 'published'` and `deletedAt IS NULL` (Art. V) — drafts never appear.
- Stable order: `publishedAt DESC`, so paging is skip/duplicate-free.

---

## Follow-up routes (NOT built in this slice — vision, inferred)

| Method/Path | Purpose | Typed errors |
|---|---|---|
| `GET /v1/search` | Cross-type keyword + filters (type/category/level/language/status) + pagination/sort, ranked, tenant + visibility scoped. | 403 authorization (kind not visible to role), 422 validation |
| `GET /v1/search/suggest` | Typeahead / partial-match suggestions. | 422 validation |
| `GET /v1/admin/search` | Admin cross-record-kind search (courses, lessons, people, organizations) with type + status filters; people-search consent-gated (Art. VI). | 403 authorization, 422 validation |

No mutating/index routes are exposed — in the vision, index maintenance is event-driven (outbox → async
indexer), never a synchronous HTTP call.
