# Phase 0 Research: Matter / Case Management (036)

The key design decisions actually taken in the shipped `apps/api/src/matters` module, each with
the rationale and the alternative rejected. Drawn from `plan.md` and the merged code. No
`NEEDS CLARIFICATION` remains.

Conventions reused from the scaffold (so we do not rediscover them):

- **`@OrgScoped` + `@RequirePermission` + `TenantPrismaService`** is the whole authorization +
  isolation mechanism — a foreign org/id is 404 *by construction* (the tenant client filters by
  the resolved `organizationId`). Default-deny: a non-`@Public` route with no matching permission
  is 403.
- **Audit emission**: typed `*-events.ts` constructors + a `*_ACTIONS` registry in
  `@repo/shared/src/audit.ts`; `AuditRecorder.KNOWN_ACTIONS` must include the new registry or
  every emit throws "Unknown audit action". The in-tx `AuditRecorder.record(event, tx)` guarantees
  no-unaudited-path.
- **Append-only DB triggers** (`migrations-extra/append_only.sql`) reuse the shared
  `audit_append_only()` RAISE for evidence tables (the `credit_note` / `privilege_interval_event`
  / `sso_login_event` precedent).
- **Server-authoritative gap-free counters** under `$queryRaw … FOR UPDATE` on the raw client
  inside a transaction (the 024 `InvoiceSequence` precedent).

---

## R1 — A NEW MatterModule (a 030/008 sibling), not an extension of an existing module

**Decision.** Ship a new `apps/api/src/matters` `MatterModule` owning four models
(`Matter`/`MatterSequence` are actually five with the counter; the EVIDENCE pair `Exhibit` +
`RecordingCertification`), a `matter:read`/`matter:manage` permission domain, and a
`MATTER_ACTIONS` audit catalog. It is a SIBLING of the 030 `PrivilegeModule` / 008
`RecordingModule`, not a feature bolted into them.

**Rationale.** A matter is a distinct aggregate that *references* meetings/recordings/files/
sessions but owns none of them. A new module keeps the matter lifecycle, the exhibit sequence,
and the certification gate in one place without reshaping any source feature (the build-order
obligation). `MatterModule` imports `AuthModule`, `RbacModule`, `AuditModule`, `AdminModule`
only.

**Alternative rejected.** Adding matter fields/endpoints onto `RecordingModule`/`PrivilegeModule`
— rejected: it would entangle the case aggregate with the recording serve path and the privilege
manifest deriver, and pull behavior dependencies into modules that must stay untouched.

---

## R2 — Read linked rows through the tenant client; never import the owning module (cycle break)

**Decision.** A linked recording/file/session is read **READ-ONLY through
`TenantPrismaService`** (`tenantPrisma.tenant.recording/file/fileVersion/mediaSession/
sealedSession/meeting`). `MatterModule` NEVER imports `RecordingModule`/`PrivilegeModule`/
`FilesModule` for behavior — only the rows, scoped by the tenant boundary. So there is no
dependency cycle, and the 030 privilege manifest deriver / the 008 recording serve path are
untouched.

**Rationale.** The matter only needs row facts (does the target belong to my org? what is its
`contentHash`? what is its `mediaSessionId`?), not the owning module's services. Reading via the
tenant client *is* the ownership check: a foreign/unknown target is invisible (404), which is
exactly the tenant-isolation guarantee (FR-002/SC-004).

**Alternative rejected.** Injecting `RecordingService`/`PrivilegeService` to fetch targets —
rejected: it creates an import edge into modules that must stay untouched and risks a cycle; the
tenant client is the non-invasive, isolation-correct path.

---

## R3 — Reuse the 014 LegalHoldsService for bulk hold (no new mechanism), one-way acyclic import

**Decision.** `MatterLegalHoldService.bulkPlace` REUSES `LegalHoldsService.place` (014) per
derived scope — no new hold model, no new column flip. `MatterModule` imports `AdminModule`
(which exports `LegalHoldsService`); `AdminModule` never imports `MatterModule`, so the edge is
one-way and acyclic. Scope derivation walks the matter's links into a de-duplicated set: each
session id → a `SESSION` hold under BOTH `RECORDING` and `CHAT` data classes; each file id → a
`FILE` hold. On top, ONE `matter.legal_hold_bulk_placed` summary is emitted; each per-scope
`place` already emits `admin.legal_hold.placed` (so every hold is audited). `place` is
idempotent, so a re-run is a no-op.

**Rationale.** The spec mandates reusing the 014 seam (FR-007: "no new mechanism"). Idempotent
`place` makes the whole bulk action safely re-runnable. The summary-on-top pattern gives one
matter-level audit fact while preserving the per-scope trail.

**Alternative rejected.** A new matter-scoped hold table or a direct column flip — rejected:
duplicates the proven 014 mechanism and bypasses its audit emission. (The plan's fallback —
calling the `LegalHold` model directly via the tenant client if the export proved awkward — was
not needed; `AdminModule` exports `LegalHoldsService` cleanly.)

---

## R4 — Gap-free, server-authoritative sequences via FOR UPDATE (two of them)

**Decision.** Two independent gap-free counters, both advanced under `$queryRaw … FOR UPDATE`
inside the caller's transaction on the **raw `PRISMA` client** (since `FOR UPDATE` needs it):

- **Matter reference** (`MatterSequence`, per `(org, year)`): `MattersService.advanceSequence`
  locks the row, bumps `lastNumber`, formats `MAT/${year}/${n.padStart(6,'0')}`. Created on
  first use (P2002 ⇒ retry the locked SELECT).
- **Exhibit number** (`Matter.exhibitCounter`, per matter): `ExhibitService.introduceWithNext
  Number` locks the matter row, computes `exhibitCounter + 1`, bumps it, and creates the exhibit;
  the `Exhibit @@unique([matterId, exhibitNumber])` is the race guard (P2002 ⇒ retry the locked
  counter).

**Rationale.** A legal exhibit/case reference must have NO gaps and NO duplicates even under
concurrency (SC-001/FR-003). `FOR UPDATE` serializes concurrent writers on the row; the
`@@unique` is the belt-and-braces race guard. This is the 024 `InvoiceSequence` precedent applied
to two scopes.

**Alternative rejected.** A Postgres `SEQUENCE` / autoincrement — rejected: a `SEQUENCE` leaves
gaps on rollback (not gap-free); a per-tenant/per-matter scope can't be a single global sequence.
An app-level `count()+1` without a lock — rejected: races would duplicate numbers.

---

## R5 — Idempotency on every create (caseNumber, link, certification)

**Decision.** Every creating operation is idempotent against its natural key:

- **`create`** — idempotent on `(organizationId, caseNumber)`: a pre-check returns the existing
  matter; a concurrent racer that loses the `@@unique` is caught (P2002) and returns the
  committed winner.
- **`addLink`** — idempotent on `(matterId, linkType, targetId)`: a pre-check returns the
  existing link; P2002 returns the committed winner.
- **`certify`** — one standing certification per recording on `recordingId @unique`: a pre-check
  returns 409 `RECORDING_ALREADY_CERTIFIED`; the `@@unique` is the race guard (also 409).
- **`bulkPlace`** — idempotent because `LegalHoldsService.place` is idempotent.

**Rationale.** Article XII (idempotent, safe retry). A re-create/re-link converges instead of
erroring; a re-certify is a deliberate 409 (re-certifying is meaningful only once, FR-006).

**Alternative rejected.** Erroring 409 on every duplicate create — rejected for `create`/
`addLink`: idempotent convergence is the spec's stated behavior; only `certify` 409s by design.

---

## R6 — Append-only EVIDENCE; mutable lifecycle; nothing reversible by this API

**Decision.** `Exhibit` and `RecordingCertification` are append-only at the DB level (UPDATE +
DELETE triggers); `Matter`/`MatterSequence`/`MatterLink` are mutable. The matter lifecycle is a
guarded one-way `OPEN → CLOSED` (`updateMany WHERE status='OPEN'`; `count !== 1` → 409); a CLOSED
matter refuses new exhibits/certifications (409 `MATTER_CLOSED`); there is no re-open endpoint.

**Rationale.** An exhibit introduction and a §65B certification ARE evidence — they must be
tamper-evident and never silently mutated/deleted (Article XVI, SC-002). The links and lifecycle
are operational state, so they stay mutable (an unlink is a delete, audited). The guarded close
prevents coercing an invalid transition (Article XII).

**Alternative rejected.** Soft-deleting exhibits/certifications (a `deletedAt` column) —
rejected: a deletable evidence row is not tamper-evident; the append-only trigger is the strong
guarantee. A free `status` reversal — rejected: the close is deliberately one-way.

---

## R7 — Snapshot the integrity hash at introduction/certification (provenance survives deletion)

**Decision.** An `Exhibit` snapshots the source's integrity hash at introduce time
(`Recording.contentHash`, or the file's CURRENT `FileVersion.contentHash`); a
`RecordingCertification` snapshots `Recording.contentHash` at certify time. The snapshot is
IMMUTABLE (append-only). The certification holds even if the media is later deleted.

**Rationale.** A §65B certificate must be pinned to *the recording as it was certified* — the
`contentHash` is the durable, content-derived, PII-free anchor (the 008 retention precedent). A
later media deletion or re-encode does not invalidate the certificate; the hash on the row is the
record.

**Alternative rejected.** Storing a live FK and re-reading the recording's current hash at read
time — rejected: it would let a later change silently alter what the certificate "means"; the
snapshot is the integrity guarantee.

---

## R8 — Certify only a FINALIZED, intact recording (the default-deny gate)

**Decision.** `certify` refuses (409 `RECORDING_NOT_CERTIFIABLE`) any recording that is not
`status === 'FINALIZED'`, has a `null` `contentHash`, or has `integrityMismatch === true`. The
recording is loaded through the tenant client (foreign/unknown → 404 first).

**Rationale.** A "true & accurate electronic record" certification is meaningless for an
in-progress or integrity-suspect recording (FR-005/SC-003). Default-deny: the gate refuses unless
all three conditions hold.

**Alternative rejected.** Certifying any recording regardless of state — rejected: it would
certify a record whose integrity is unverified, defeating §65B.

---

## R9 — matter:read / matter:manage; manage is privileged (MFA-gated); Auditor read-only

**Decision.** A two-permission domain (`packages/shared/src/rbac.ts`):
`matter:read` (granted OWNER/ADMIN/AUDITOR) and `matter:manage` (granted OWNER/ADMIN). All GET
routes require `matter:read`; all mutating routes (`create`/`update`/`close`/`addLink`/
`removeLink`/`introduce`/`certify`/`bulkPlace`) require `matter:manage`. `matter:manage` is in
BOTH `MUTATING_PERMISSIONS` and `PRIVILEGED_PERMISSIONS`, so a write is MFA-gated (an Owner/Admin
without MFA → 403 `MFA_ENROLLMENT_REQUIRED`). `matter:read` is deliberately absent from
`MUTATING`/`PRIVILEGED` (the Auditor read-only invariant). The whole surface is `@OrgScoped`;
there is NO `@Public` participant plane (matters are staff-authored).

**Rationale.** The §65B certification and the bulk legal-hold are trust-relevant evidentiary
mutations, so `matter:manage` is privileged like `legalhold:manage` / `consent:manage`. The
Auditor reads the case trail but mutates/holds nothing (US5/FR-009) — inherited for free because
the role matrix grants only `matter:read`. Default-deny: a HOST (no `matter:*`) is 403 on reads
AND writes.

**Alternative rejected.** Making `matter:manage` non-privileged (no MFA) like
`attendance:manage` — rejected: evidentiary certification + legal-hold are compliance-grade
mutations warranting the step-up. Granting the Auditor `matter:manage` for "read-write
convenience" — rejected: breaks the read-only invariant.

---

## R10 — Every action audited PII-free in the same transaction (no parallel store)

**Decision.** An 8-action `MATTER_ACTIONS` catalog
(`matter.created | .updated | .closed | .link_added | .link_removed |
exhibit.introduced | certification.recording_certified | matter.legal_hold_bulk_placed`) with
typed constructors in `matter-events.ts`, recorded through the UNCHANGED `AuditRecorder.record`
into the live 009 hash-chained store, in the SAME transaction as the state change (so there is no
unaudited path). The bulk-place summary is recorded post-loop (the per-scope
`admin.legal_hold.placed` events come from 014's `place`). Every payload carries only ids /
references / a gap-free exhibit number / a sha256 `contentHash` / PII-free labels — never a case
party's name or content (structurally excluded by the constructor shapes; the
`matter-audit-catalog.spec.ts` asserts no forbidden key).

**Rationale.** Article XIV + FR-008: every trust-relevant integration action goes to the 009 log
through the established recorder; no parallel store; the in-tx emit guarantees no-unaudited-path.
The catalog-completeness test proves the constructors produce EXACTLY the catalog (no
over-auditing) and carry no forbidden key.

**Alternative rejected.** A separate matter audit table — rejected (no parallel audit store; 009
owns integrity). Best-effort post-commit audit — rejected: a crash between commit and audit
leaves an unaudited action; the in-tx emit prevents it.

---

## R11 — OATH/witness markers reuse the 030 privilege-interval custody (no new ledger)

**Decision.** OATH/witness-testimony markers reuse the 030 privilege-interval label/reason
custody (an i18n key, e.g. `OATH_ADMINISTERED`) on the session timeline rather than introducing a
new ledger model — recorded as an Assumption in the spec. A dedicated witness-testimony marker
model is a follow-up only if the i18n-key reuse proves insufficient. (No new model for markers
ships in 036.)

**Rationale.** The 030 custody ledger already models timeline markers; reusing it avoids a new
table and a new write path for what is a labeled timeline event. The build-order rule favors
reusing the existing seam.

**Alternative rejected.** A new `WitnessTestimonyMarker` model in 036 — rejected for now: the
030 custody ledger is sufficient; a dedicated model is deferred (descoped, with the
exhibit-stamp-into-bytes + cross-matter exhibit-bundle PDF export).
