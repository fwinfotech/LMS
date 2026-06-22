# Contract: Matter lifecycle + polymorphic links (US1)

`MattersController` — `@ApiTags('matters')`, base `/orgs/:orgId/matters`. The matter aggregate
(idempotent create, guarded close) and its evidentiary links (ownership-verified, idempotent).
All routes `@OrgScoped`; GET = `matter:read`, mutations = `matter:manage` (privileged → MFA).

## `GET /orgs/:orgId/matters` — list (read)

`@RequirePermission('matter:read')`. Query (`ListMattersQueryDto`):
`?status=OPEN|CLOSED` (optional), `?limit=` (default 25, ≤ `MAX_PAGE_LIMIT`), `?cursor=`.

**Response 200** (`MatterListDto`):
```jsonc
{
  "items": [ /* MatterDto */ ],
  "nextCursor": "…" | null
}
```
Newest-first (`createdAt desc, id desc`); `nextCursor` null when the page is the last.

## `GET /orgs/:orgId/matters/:id` — get one (read)

`@RequirePermission('matter:read')`.

**Response 200** (`MatterDto`):
```jsonc
{
  "id": "uuid",
  "caseNumber": "CASE-2026-001",
  "referenceNumber": "MAT/2026/000001",   // server-authoritative, gap-free per org/year
  "title": "Acme v. Beta",                // a business label (no privileged content)
  "status": "OPEN" | "CLOSED",
  "exhibitCount": 0,                       // derived count of introduced exhibits
  "createdAt": "2026-06-21T…Z",
  "closedAt": "…Z" | null
}
```

## `POST /orgs/:orgId/matters` — create (idempotent on caseNumber)

`@RequirePermission('matter:manage')` (Owner/Admin; privileged → MFA).

**Request body** (`CreateMatterDto`):
```jsonc
{ "caseNumber": "CASE-2026-001", "title": "Acme v. Beta" }   // both required, non-empty
```
`caseNumber` ≤ 120 chars; `title` ≤ 300 chars.

**Response 201** (`MatterDto`). A re-create with the same `caseNumber` returns the EXISTING matter
(same `id` + `referenceNumber`), 201 — idempotent (FR-001). Emits `matter.created`.

## `PATCH /orgs/:orgId/matters/:id` — update editable fields

`@RequirePermission('matter:manage')`.

**Request body** (`UpdateMatterDto`):
```jsonc
{ "title": "Acme v. Beta (amended)" }   // optional; non-empty ≤ 300 when present
```

**Response 200** (`MatterDto`). A no-op title change returns current without an audit event;
otherwise emits `matter.updated` (old/new title).

## `POST /orgs/:orgId/matters/:id/close` — close (guarded)

`@RequirePermission('matter:manage')`, `@HttpCode(200)`.

**Response 200** (`MatterDto`) with `status: "CLOSED"`, `closedAt`. Emits `matter.closed`.
Guarded `OPEN → CLOSED` (`updateMany WHERE status='OPEN'`); a double-close → **409
MATTER_ALREADY_CLOSED** (never coerced). A CLOSED matter thereafter refuses new
exhibits/certifications (**409 MATTER_CLOSED**).

## `GET /orgs/:orgId/matters/:id/links` — list a matter's links (read)

`@RequirePermission('matter:read')`.

**Response 200** (`MatterLinkListDto`): `{ "items": [ /* MatterLinkDto */ ] }`, newest-first.

## `POST /orgs/:orgId/matters/:id/links` — link a target (verified, idempotent)

`@RequirePermission('matter:manage')`.

**Request body** (`CreateMatterLinkDto`):
```jsonc
{
  "linkType": "MEETING" | "RECORDING" | "FILE" | "MEDIA_SESSION" | "SEALED_SESSION",
  "targetId": "uuid"
}
```

**Response 201** (`MatterLinkDto`):
```jsonc
{ "id": "uuid", "linkType": "MEETING", "targetId": "uuid", "createdAt": "…Z" }
```
The target is ownership-verified through the tenant client — a foreign/unknown target → **404
NOT_FOUND** (tenant isolation, FR-002). A re-link `(matter, linkType, targetId)` returns the
existing link (idempotent). Emits `matter.link_added`.

## `DELETE /orgs/:orgId/matters/:id/links/:linkId` — remove a link

`@RequirePermission('matter:manage')`, `@HttpCode(204)`.

**Response 204** (no body). An unknown/foreign link (or one belonging to another matter) → **404
NOT_FOUND**. Emits `matter.link_removed`.

## Errors

- **404 NOT_FOUND** — unknown/foreign matter, link, or link target (cross-tenant
  indistinguishable).
- **409 MATTER_ALREADY_CLOSED** — a close against a matter already CLOSED.
- **403 PERMISSION_DENIED** — non-permitted actor (recorded). Auditor denied on every mutation.
- **403 MFA_ENROLLMENT_REQUIRED** — an Owner/Admin without MFA on a mutation (`matter:manage` is
  privileged).
- **400 VALIDATION_FAILED** — a missing/over-long field or an unknown enum value.
