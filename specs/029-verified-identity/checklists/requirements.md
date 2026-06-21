# Requirements Checklist: Verified Party/Witness Identity (029)

**Purpose**: Map each functional requirement (FR) and user scenario (US) in [spec.md](../spec.md) to its shipped status and the safety-invariant test(s) that prove it.
**Feature**: [spec.md](../spec.md) · [plan.md](../plan.md) · [data-model.md](../data-model.md) · [contracts/](../contracts/)
**Status**: All requirements **DONE** (shipped + merged to `main`).

Test files (all under `apps/api/test/`):
- `identity-verification.spec.ts` — the critical-path invariants over a booted Nest app with the REAL gate adapters wired in.
- `identity-verification-immutability.spec.ts` — the append-only / state-guard DB trigger.
- `identity-proofing-mock.spec.ts` — the deterministic proofing mock.
- `identity-verification-audit-catalog.spec.ts` — no-unaudited-path + PII-free constructors.

## Functional requirements

- [x] **FR-001** — NO-ADMIT-WITHOUT-VERIFIED: an `IDENTITY_CHECK`-gated meeting refuses media admission for any subject without a standing VERIFIED record.
  Shipped: `MediaService.requireVerifiedIdentity` consults `JOIN_IDENTITY_GATE_PORT` (real `JoinIdentityGateAdapter` → `hasVerified`) after `requireConsent`; `BLOCKED` → 403 `IDENTITY_REQUIRED`, no credential minted.
  Proven: `identity-verification.spec.ts` → **"NO-ADMIT-WITHOUT-VERIFIED-IDENTITY: mint is blocked (403 IDENTITY_REQUIRED) until VERIFIED, then mints"**.

- [x] **FR-002** — Status transitions PENDING → VERIFIED | REJECTED, server-authoritative via the proofing port; once VERIFIED append-only (no revert, no delete; `verifiedAt` never cleared).
  Shipped: `IdentityVerificationService.verify` runs the guarded transition; the `identity_verification_immutable()` trigger (`migrations-extra/append_only.sql`) backstops it at the DB.
  Proven: `identity-verification-immutability.spec.ts` → **"a VERIFIED row CANNOT revert to PENDING"**, **"… CANNOT revert to REJECTED"**, **"verifiedAt cannot be cleared on a VERIFIED row"**, **"a VERIFIED row CANNOT be DELETEd (append-only)"**, **"a PENDING row may still legitimately advance to VERIFIED"**.

- [x] **FR-003** — The `IDENTITY_CHECK` required step is SATISFIED only when the backing verdict is ALLOWED (≥1 required subject VERIFIED); BLOCKED otherwise (no silent skip).
  Shipped: `RequiredStepsService.evaluateVerdict` delegates `IDENTITY_CHECK` to `IDENTITY_VERDICT_PORT` (real `IdentityVerdictAdapter` → `hasAnyVerified`); BLOCKED → 403 `REQUIRED_STEP_BYPASS_DENIED`, step stays PENDING; ALLOWED → satisfy with `satisfactionSource: "IDENTITY_VERIFIED"`.
  Proven: `identity-verification.spec.ts` → **"HOST-SATISFY GATE: IDENTITY_CHECK satisfy is refused (403) until a subject is VERIFIED, then succeeds with source IDENTITY_VERIFIED"**.

- [x] **FR-004** — The proofing port is deterministic and mockable; NO live IDV in dev/tests; the live adapter rebinds with no interface change.
  Shipped: `MockIdentityProofingAdapter` behind `IDENTITY_PROOFING_PORT` (`MOCK_REJECT` → REJECTED, else VERIFIED); `IDENTITY_PROOFING_LIVE_ENABLED` (default false) gates a future live adapter.
  Proven: `identity-proofing-mock.spec.ts` → **"a null challenge VERIFIES (MOCK_AUTO)"**, **"an arbitrary challenge VERIFIES (deterministic)"**, **"the reserved MOCK_REJECT challenge REJECTS (deterministic)"**, **"is stable across repeated calls (no randomness)"**.

- [x] **FR-005** — Every state change (started/verified/rejected/join_denied) is audited PII-free through the 009 hash-chained recorder; payloads carry ids/status/method only.
  Shipped: `IdentityVerificationEvents` constructors + `IDENTITY_VERIFICATION_ACTIONS` in `@repo/shared` spread into `AuditRecorder.KNOWN_ACTIONS`; the `started`/`verified`/`rejected` emits in the service + the `join_denied` emit in `MediaService`; the constructor shapes structurally omit PII.
  Proven: `identity-verification-audit-catalog.spec.ts` → **"every IDENTITY_VERIFICATION_ACTIONS entry has a typed constructor that emits it"**, **"every typed identity-verification constructor is PII-free (no token/secret/document)"**; plus `identity-verification.spec.ts` → **"DETERMINISTIC MOCK + AUDIT: verify emits verified/rejected, status is self-readable"** (asserts the `newValue` carries only status/method).

- [x] **FR-006** — Tenant-scoped (every row `organizationId`; one org never reads another's); idempotent (a duplicate verify for `(org, meeting, subject)` returns the same row, no duplicate events).
  Shipped: `organizationId` on every row + the `@@unique([organizationId, meetingId, subjectKey])` idempotency anchor; `verify` returns an already-VERIFIED row unchanged and catches `P2002` in `ensurePending`; the admin read filters by the guard-proven path `:orgId`.
  Proven: `identity-verification.spec.ts` → **"IDEMPOTENCY: a duplicate verify returns the same row, no second started event (FR-006)"** (asserts same `id`, exactly one row, `started` emitted once); tenant isolation via the admin evidence read (**"AUDITOR EVIDENCE …"** returns only the own-org meeting's records) + the cross-cutting `tenant-isolation-matrix.spec.ts` backstop.

- [x] **FR-007** — Default-deny: any ambiguity (no record / PENDING / REJECTED) BLOCKS at both the media-mint and the required-step-satisfy seams.
  Shipped: both real adapters default-deny — the media gate BLOCKs a non-VERIFIED subject; the host verdict returns BLOCKED until a subject is VERIFIED.
  Proven: `identity-verification.spec.ts` → **"DEFAULT-DENY: a REJECTED subject (deterministic mock MOCK_REJECT) stays blocked at mint"** + the BLOCKED leg of **"HOST-SATISFY GATE …"**.

- [x] **FR-008** — A meeting WITHOUT an `IDENTITY_CHECK` step is NOT identity-gated (the safe default holds; existing behavior unchanged).
  Shipped: both gate adapters resolve ALLOWED when `meetingRequiresIdentity` is false; the safe-default `AllowAllJoinIdentityGateAdapter` / `RecordedIdentityVerdictAdapter` are retained as the documented fallback.
  Proven: `identity-verification.spec.ts` → **"NO-REQUIRED-STEP PASS-THROUGH: a meeting WITHOUT an IDENTITY_CHECK step mints normally (FR-008)"**.

## User scenarios

- [x] **US1** (party/witness, tele-law) — verify before any A/V credential; VERIFIED admits, REJECTED/PENDING refuses 403 `IDENTITY_REQUIRED`.
  Proven: the NO-ADMIT + DEFAULT-DENY tests above (`identity-verification.spec.ts`).

- [x] **US2** (host) — the checklist shows `IDENTITY_CHECK` PENDING; the host cannot mark it SATISFIED (403 `REQUIRED_STEP_BYPASS_DENIED`) until a subject is VERIFIED; recording-start is transitively gated.
  Proven: the **"HOST-SATISFY GATE …"** test (`identity-verification.spec.ts`); recording-start gating is inherited from the 011 required-step framework (the verdict is the same `IDENTITY_VERDICT_PORT`).

- [x] **US3** (auditor) — an Owner/Admin/Auditor lists a meeting's PII-free identity-verification records for evidence.
  Proven: `identity-verification.spec.ts` → **"AUDITOR EVIDENCE: the admin list returns the meeting's PII-free verification records (consent:read)"** (asserts the DTO omits `subjectAccountId`).

## Constitutional invariants (cross-cutting)

- [x] **Article VII (tenant isolation)** — `organizationId` on every row; raw reads scoped by the token's / path's org claim. Backstop: `apps/api/test/tenant-isolation-matrix.spec.ts` (add a row for any new org-scoped surface).
- [x] **Article X (server-authoritative + idempotent)** — verdicts computed server-side from stored state; the `@@unique` makes verify idempotent.
- [x] **Article XIV (audit, no PII, no unaudited path)** — all four actions in `KNOWN_ACTIONS` with typed PII-free constructors (`identity-verification-audit-catalog.spec.ts`); the generalized `audit-pii-free-generalized.spec.ts` covers a representative action per catalog.
- [x] **Default-deny authorization** — both gates BLOCK on ambiguity (FR-007); the admin read is `@RequirePermission('consent:read')` (no public default).
