# Contract: Exhibit introduction (US2)

`ExhibitsController` — `@ApiTags('matters')`, base `/orgs/:orgId/matters/:id/exhibits`. Introduce
a recording/file as an exhibit, assigned the NEXT sequential, gap-free, unique-per-matter exhibit
number (1..N — no gaps, no duplicates, even under concurrency), snapshotting the source's
integrity hash at introduction. The introduction record is APPEND-ONLY (the `matter_exhibit` DB
trigger refuses UPDATE/DELETE).

## `GET /orgs/:orgId/matters/:id/exhibits` — list (read)

`@RequirePermission('matter:read')`.

**Response 200** (`ExhibitListDto`): `{ "items": [ /* ExhibitDto */ ] }`, ordered by
`exhibitNumber asc`. A foreign/unknown matter → **404**.

## `POST /orgs/:orgId/matters/:id/exhibits` — introduce (next gap-free number)

`@RequirePermission('matter:manage')` (Owner/Admin; privileged → MFA).

**Request body** (`IntroduceExhibitDto`):
```jsonc
{
  "sourceType": "RECORDING" | "FILE",
  "sourceId": "uuid",                 // the recording / file id introduced (ownership-verified)
  "title": "Call recording exhibit"   // a business label, non-empty ≤ 300 (no privileged content)
}
```

**Response 201** (`ExhibitDto`):
```jsonc
{
  "id": "uuid",
  "exhibitNumber": 1,                  // gap-free, sequential per matter (1..N)
  "exhibitMark": "EX-001",             // rendered EX-${number.padStart(3,'0')}
  "sourceType": "RECORDING",
  "sourceId": "uuid",
  "sourceContentHash": "…sha256…" | null,  // snapshotted source integrity hash (null if none)
  "title": "Call recording exhibit",
  "createdAt": "…Z"
}
```

### Behavior
- **Gap-free number.** `exhibitNumber = Matter.exhibitCounter + 1`, bumped under `FOR UPDATE` on
  the matter row inside the introduce transaction so concurrent introductions serialize; the
  `Exhibit @@unique([matterId, exhibitNumber])` is the race guard (P2002 ⇒ retry the locked
  counter). N introductions (serial or parallel) yield a contiguous `1..N` (FR-003/SC-001).
- **Hash snapshot (FR-004).** `RECORDING` → the recording's `contentHash`; `FILE` → the file's
  CURRENT `FileVersion.contentHash`. A source with no hash yet snapshots `null`.
- **Ownership.** The source is read through the tenant client — a foreign/unknown source →
  **404 NOT_FOUND** (tenant isolation, SC-004).
- **Closed matter.** Introducing on a CLOSED matter → **409 MATTER_CLOSED**.
- **Append-only.** A direct DB UPDATE/DELETE of the row is refused by the trigger (SC-002).
- Emits `exhibit.introduced` (the gap-free number + the source hash, PII-free) in the same tx.

## Errors

- **404 NOT_FOUND** — unknown/foreign matter or source.
- **409 MATTER_CLOSED** — introducing on a CLOSED matter.
- **403 PERMISSION_DENIED** — non-permitted actor (Auditor denied).
- **403 MFA_ENROLLMENT_REQUIRED** — an Owner/Admin without MFA (`matter:manage` is privileged).
- **400 VALIDATION_FAILED** — a missing field or an unknown `sourceType`.
