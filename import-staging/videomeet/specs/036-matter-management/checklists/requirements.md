# Requirements Checklist: Matter / Case Management (036)

**Purpose**: Trace every FR / SC in [spec.md](../spec.md) to its SHIPPED implementation + the
safety-invariant test(s) that prove it. This feature is built + merged; all items are DONE.
**Feature**: [spec.md](../spec.md) · **Plan**: [plan.md](../plan.md) · **Code**:
`apps/api/src/matters`

Proving tests (the loudly-named invariants):
- `apps/api/test/matters.spec.ts` — acceptance + the evidentiary invariants.
- `apps/api/test/matters-rbac.spec.ts` — authorization matrix, Auditor read-only, privileged MFA.
- `apps/api/test/matter-audit-catalog.spec.ts` — audit catalog completeness + PII-freeness.

## Functional Requirements

- [x] **FR-001** — Matter org-scoped; `caseNumber` unique per org; create idempotent on
  `caseNumber`. → `Matter @@unique([organizationId, caseNumber])` + `MattersService.create`
  (pre-check + P2002 winner). **Test:** `matters.spec.ts` › "creates a matter with a gap-free
  server reference + caseNumber, idempotent on caseNumber".
- [x] **FR-002** — Links to MEETING/RECORDING/FILE/MEDIA_SESSION/SEALED_SESSION; each
  ownership-verified through the tenant client (foreign → 404); links idempotent. →
  `MattersService.assertTargetBelongsToOrg` + `MatterLink @@unique([matterId, linkType,
  targetId])`. **Test:** `matters.spec.ts` › "links meetings/recordings/files/sessions … re-link
  is idempotent" + "refuses a cross-org link target with 404".
- [x] **FR-003** — Exhibit numbers server-authoritative, sequential, gap-free, unique per matter;
  introduction append-only. → `ExhibitService.introduceWithNextNumber` (`FOR UPDATE` on
  `Matter.exhibitCounter` + `Exhibit @@unique([matterId, exhibitNumber])`); `matter_exhibit`
  append-only triggers. **Test:** `matters.spec.ts` › `INV-EXHIBIT-SEQUENTIAL-NO-GAPS`
  (serial + concurrent) + `INV-EXHIBIT-APPEND-ONLY`.
- [x] **FR-004** — Exhibit snapshots the source recording/file integrity hash at introduction. →
  `ExhibitService.resolveSourceHash` (recording `contentHash` / current `FileVersion.
  contentHash`). **Test:** `matters.spec.ts` › `INV-EXHIBIT-SEQUENTIAL-NO-GAPS` (asserts
  `sourceContentHash === recording.contentHash`) + "introduces a FILE exhibit snapshotting the
  file version contentHash".
- [x] **FR-005** — `RecordingCertification` snapshots `Recording.contentHash`; refused unless the
  recording is FINALIZED with a `contentHash` and no integrity mismatch. →
  `CertificationService.certify` gate (`status==='FINALIZED' && contentHash!==null &&
  !integrityMismatch`). **Test:** `matters.spec.ts` › "certifies a FINALIZED recording … hash
  equals the recording contentHash" + `INV-CERTIFY-GATE` (un-finalized + mismatched → 409).
- [x] **FR-006** — Certification append-only + immutable; one standing certification per
  recording (re-certify → 409). → `RecordingCertification recordingId @unique` +
  `recording_certification` append-only triggers; pre-check + P2002 → 409. **Test:**
  `matters.spec.ts` › `INV-CERTIFICATION-APPEND-ONLY-IMMUTABLE` + "re-certifying a recording is
  refused 409".
- [x] **FR-007** — Bulk legal-hold reuses the 014 `LegalHoldsService.place` per linked
  SESSION/FILE scope (no new mechanism); idempotent. → `MatterLegalHoldService.bulkPlace` +
  `deriveScopes` (one-way import of `AdminModule`). **Test:** `matters.spec.ts` ›
  `INV-LEGAL-HOLD-BULK-AUDITED` (asserts `Recording.legalHold`/`File.legalHold` flipped; rerun
  no-op).
- [x] **FR-008** — Every action audited PII-free in the same transaction as the state change. →
  8-action `MATTER_ACTIONS` + `matter-events.ts` + in-tx `AuditRecorder.record`. **Test:**
  `matter-audit-catalog.spec.ts` (every action produced by a constructor; exactly the catalog; no
  forbidden key) + `matters.spec.ts` › "removes a link (audited)" + the bulk-audited invariant.
- [x] **FR-009** — `matter:read` = OWNER/ADMIN/AUDITOR; `matter:manage` = OWNER/ADMIN (mutating +
  privileged, MFA-gated); default-deny. → `rbac.ts` (`matter:read`/`matter:manage` in
  `ROLE_PERMISSIONS`, `matter:manage` in `MUTATING` + `PRIVILEGED`). **Test:** `matters-rbac.
  spec.ts` › `INV-AUDITOR-READS`, `INV-MATTER-DEFAULT-DENY` (Auditor + HOST), "matter:manage is
  PRIVILEGED … MFA_ENROLLMENT_REQUIRED".

## Success Criteria

- [x] **SC-001** — N exhibit introductions yield numbers 1..N with no gaps under concurrency. →
  **Test:** `matters.spec.ts` › `INV-EXHIBIT-SEQUENTIAL-NO-GAPS (concurrent)` (8 parallel → a
  contiguous `1..8`, `Set.size === 8`).
- [x] **SC-002** — Direct UPDATE/DELETE on an exhibit or certification is DB-refused. → **Test:**
  `matters.spec.ts` › `INV-EXHIBIT-APPEND-ONLY` + `INV-CERTIFICATION-APPEND-ONLY-IMMUTABLE`
  (`h.prisma.exhibit.update/delete` and `recordingCertification.update/delete` reject).
- [x] **SC-003** — A certification's hash equals the recording's `contentHash`; an un-finalized
  recording cannot be certified. → **Test:** `matters.spec.ts` › "certifies a FINALIZED recording
  … hash equals the recording contentHash" + `INV-CERTIFY-GATE`.
- [x] **SC-004** — A cross-org matter/link/exhibit/certification is unreachable (404). → **Test:**
  `matters.spec.ts` › `INV-MATTER-TENANT-ISOLATED` (get / listExhibits / listCertifications /
  close / addLink against a foreign matter → 404) + "refuses a cross-org link target with 404".
- [x] **SC-005** — A bulk-place holds every linked scope and is fully audited. → **Test:**
  `matters.spec.ts` › `INV-LEGAL-HOLD-BULK-AUDITED` (3 scopes placed; `matter.legal_hold_bulk_
  placed` once + `admin.legal_hold.placed` ≥ 3; columns flipped; idempotent rerun).

## Assumptions / Out-of-scope (recorded, not implemented in 036)

- [x] OATH/witness markers reuse the 030 privilege-interval label/reason custody (an i18n key) —
  NO new marker model ships in 036 (deferred follow-up). See [research.md](../research.md) R11.
- [x] Exhibit-stamp-into-bytes + a cross-matter exhibit-bundle PDF export — DESCOPED follow-ups
  (spec "Out of Scope (V2)"); participant-facing exhibit viewer / byte-burned watermark / signed
  bundle export not built.

## Constitutional gates (verified by the shipped code)

- [x] **Tenant isolation (Art. VII)** — every model `organizationId`-scoped, registered in the
  tenant catalog (`packages/database/src/tenant.ts` 333–337); all routes `@OrgScoped`.
- [x] **Default-deny RBAC (Art. VI)** — no `@Public` plane; Auditor read-only inherited from the
  role matrix; `matter:manage` privileged (MFA).
- [x] **Append-only evidence (Art. XVI)** — `matter_exhibit` + `recording_certification` triggers
  in `migrations-extra/append_only.sql` (736–771).
- [x] **Audit, no parallel store (Art. XIV)** — in-tx emit through the 009 recorder; PII-free
  constructors; catalog completeness asserted.
- [x] **Server-authoritative gap-free counters (Art. X/XII)** — `MatterSequence` +
  `Matter.exhibitCounter` under `FOR UPDATE`; idempotent create/link/bulk-place.

## Notes

All five SCs and nine FRs are shipped and proven by named invariants. The plan's tasks
T001–T020 are reflected in the merged module; the contract is regenerated into
`packages/api-client/src/schema.ts`.
