# Quickstart: Matter / Case Management (036)

How to exercise feature 036 locally against its REAL endpoints. The whole surface is
`@OrgScoped` under `/orgs/{orgId}/matters/...` with `@RequirePermission('matter:read' |
'matter:manage')` — there is NO `@Public` participant plane (matters are staff-authored).
References [data-model.md](./data-model.md), [contracts/](./contracts/), and the
[plan](./plan.md); does not duplicate field lists or implementation bodies.

## Prerequisites

- Postgres dev cluster up (Postgres.app on `localhost:5434` per the local-db-setup note), and
  `DATABASE_URL=postgresql://videomeet:videomeet@localhost:5434/videomeet`.
- From repo root: `pnpm install` (regenerates the Prisma client).
- Apply the additive migration (idempotent if already applied):
  `pnpm --filter @repo/database migrate:dev -- --name 036_matter_management`. It adds `matter`,
  `matter_sequence`, `matter_link`, `matter_exhibit`, `recording_certification`, the three enums,
  the `Organization` back-relations, and the four append-only triggers (on `matter_exhibit` +
  `recording_certification`).
- Auth: act as an **Owner/Admin with MFA enabled** for any write (`matter:manage` is privileged
  → MFA-gated). An **Auditor** can do every read. A HOST has no `matter:*` and is 403 everywhere.

## 1. Aggregate a case (US1) — `matter:manage` / `matter:read`

1. Create a matter:
   `POST /orgs/{orgId}/matters` `{ "caseNumber": "CASE-2026-001", "title": "Acme v. Beta" }`
   → **201** `MatterDto` with a server-authoritative `referenceNumber` matching
   `^MAT/\d{4}/\d{6}$` (e.g. `MAT/2026/000001`), `status: "OPEN"`, `exhibitCount: 0`.
2. **Idempotent re-create**: re-POST the same `caseNumber` (any `title`) → **201** returning the
   SAME `id` + `referenceNumber` (no duplicate, no new reference burned).
3. Link the evidentiary set (each idempotent, target ownership-verified):
   `POST /orgs/{orgId}/matters/{id}/links` `{ "linkType": "MEETING", "targetId": "<meetingId>" }`
   → **201** `MatterLinkDto`. Repeat for `RECORDING` / `FILE` / `MEDIA_SESSION` /
   `SEALED_SESSION`. A re-link returns the existing link id.
4. `GET /orgs/{orgId}/matters/{id}/links` → the four-item evidentiary set.
5. **Guard (tenant isolation):** link another org's target id → **404 NOT_FOUND** (foreign
   targets are invisible; SC-004).
6. Remove a link: `DELETE /orgs/{orgId}/matters/{id}/links/{linkId}` → **204** (audited
   `matter.link_removed`).

## 2. Exhibit lifecycle (US2) — `matter:manage`

1. Introduce an exhibit:
   `POST /orgs/{orgId}/matters/{id}/exhibits`
   `{ "sourceType": "RECORDING", "sourceId": "<recordingId>", "title": "Call recording" }`
   → **201** `ExhibitDto` with `exhibitNumber: 1`, `exhibitMark: "EX-001"`, and
   `sourceContentHash` equal to the recording's `contentHash` snapshot.
2. **Gap-free invariant:** N serial introductions yield `exhibitNumber` `1..N`; 8 *parallel*
   introductions still yield a contiguous `1..8` with no gaps/dups (the `FOR UPDATE` counter +
   the `@@unique([matterId, exhibitNumber])` race guard; SC-001).
3. A `FILE` source snapshots the file's CURRENT `FileVersion.contentHash`.
4. `GET /orgs/{orgId}/matters/{id}/exhibits` → the exhibits ordered by number.
5. **Append-only guard:** a direct DB `UPDATE`/`DELETE` of `matter_exhibit` is refused by the
   trigger (`INV-EXHIBIT-APPEND-ONLY`; SC-002).

## 3. §65B certification (US3) — `matter:manage`

1. Certify a FINALIZED recording:
   `POST /orgs/{orgId}/matters/{id}/certifications`
   `{ "recordingId": "<recordingId>", "statementRef": "sec65b.standard" }`
   → **201** `RecordingCertificationDto` whose `contentHash` equals the recording's `contentHash`
   (SC-003).
2. `GET /orgs/{orgId}/matters/{id}/certifications` → the matter's certifications.
3. **Gate (FR-005):** certify an `ACTIVE` (un-finalized) recording, or one with
   `integrityMismatch` → **409 RECORDING_NOT_CERTIFIABLE**.
4. **One-per-recording (FR-006):** re-certify the same recording → **409
   RECORDING_ALREADY_CERTIFIED**.
5. **Append-only guard:** a direct DB `UPDATE`/`DELETE` of `recording_certification` is
   refused by the trigger (`INV-CERTIFICATION-APPEND-ONLY-IMMUTABLE`; SC-002).

## 4. Bulk legal-hold across a matter (US4) — `matter:manage`

1. With a matter linked to a `MEDIA_SESSION` and a `FILE`:
   `POST /orgs/{orgId}/matters/{id}/legal-hold` `{ "reason": "litigation hold" }`
   → **200** `BulkLegalHoldResultDto` `{ "scopeCount": 3, "placedCount": 3 }` (1 session × 2
   data classes RECORDING+CHAT + 1 file = 3).
2. Verify the hold reached the data: the linked `Recording.legalHold` and `File.legalHold`
   columns are now `true` (the 014 seam).
3. **Audit:** one `matter.legal_hold_bulk_placed` summary + ≥3 per-scope
   `admin.legal_hold.placed` events (`INV-LEGAL-HOLD-BULK-AUDITED`; SC-005).
4. **Idempotent:** re-run → the same `scopeCount`/`placedCount` (no duplicate holds).

## 5. Lifecycle + guards

1. Close: `POST /orgs/{orgId}/matters/{id}/close` → **200** `status: "CLOSED"`.
2. Double-close → **409 MATTER_ALREADY_CLOSED** (guarded transition, never coerced).
3. A CLOSED matter refuses a new exhibit/certification → **409 MATTER_CLOSED**.
4. `PATCH /orgs/{orgId}/matters/{id}` `{ "title": "Acme v. Beta (amended)" }` → **200** (a no-op
   title change returns current without audit noise).

## 6. Authorization + tenant isolation (US5)

- **Auditor read-only:** an AUDITOR token → **200** on `GET /matters`, `GET /matters/{id}`,
  `GET .../exhibits`, `GET .../certifications`; **403 PERMISSION_DENIED** on every write
  (`INV-AUDITOR-READS` + `INV-MATTER-DEFAULT-DENY`).
- **Default-deny:** a HOST (no `matter:*`) → **403 PERMISSION_DENIED** on reads AND writes.
- **Privileged write:** an Owner/Admin **without MFA** → **403 MFA_ENROLLMENT_REQUIRED** on any
  write; the same no-MFA owner can still READ (`matter:read` is not privileged).
- **Tenant isolation:** an Org-A token addressing an Org-B matter id → **404 NOT_FOUND** on every
  read/write path (`GET`, `list exhibits`, `list certifications`, `close`, `addLink`;
  `INV-MATTER-TENANT-ISOLATED`, SC-004).

## 7. Regenerate the contract + run the gates

```bash
pnpm --filter @repo/api-client generate   # openapi:emit then regenerate + commit schema.ts
DATABASE_URL=postgresql://videomeet:videomeet@localhost:5434/videomeet pnpm gate
```

Targeted spec files: `apps/api/test/matters.spec.ts` (acceptance + the loud invariants),
`apps/api/test/matters-rbac.spec.ts` (authorization matrix + Auditor read-only + the privileged
MFA gate), `apps/api/test/matter-audit-catalog.spec.ts` (catalog completeness + PII-free).
