# Phase 0 Research: Verified Party/Witness Identity (029)

The key design decisions actually taken in the shipped feature, each with its rationale and the alternative rejected. Grounded in [plan.md](./plan.md), the `apps/api/src/verified-identity/*` module, the two rebound ports in `apps/api/src/templates` + `apps/api/src/media`, and the invariant tests in `apps/api/test/identity-verification*.spec.ts`.

Conventions reused from the scaffold (so we did not rediscover them):

- **Sibling module, never an extension.** `VerifiedIdentityModule` is modeled on `ConsentModule` (012) and the guardian-consent feature (023): it OWNS verified party/witness identity, imports ONLY `AuthModule` / `RbacModule` / `AuditModule`, and is imported BY its consumers (`TemplatesModule`, `MediaModule`) — never the reverse.
- **Port + safe-default adapter seam.** A cross-feature seam is a DI symbol bound to a safe-default adapter, rebound by the owning feature via `useExisting` (the `ATTENDANCE_VERDICT_PORT` / `JOIN_CONSENT_GATE_PORT` precedent).
- **Token-in-handler on `@Public()` surfaces.** A participant-facing route is `@Public()`, verifies the 002 `guest_session` / `meeting_host` token IN the handler via `TokenService`, and reads through the raw global `PrismaClient` scoped by the token's `org` claim (the 004/012/027/028 split).
- **Typed audit constructors + a `*_ACTIONS` registry.** Audit events flow through the live 009 `AuditRecorder`; the constructor parameter shapes structurally exclude PII, and every action string is in `AuditRecorder.KNOWN_ACTIONS` (else the emit throws "Unknown audit action").

---

## R1 — Reuse the 011 required-step framework; do NOT build a new gate

**Decision.** The 011 required-step framework already defines the `IDENTITY_CHECK` step type and routes it through `RequiredStepsService.evaluateVerdict` (which returned an inline `ALLOWED` / `'RECORDED'` safe default before 029). 029 binds the REAL verdict at that exact seam via a NEW `IDENTITY_VERDICT_PORT` (the `ATTENDANCE_VERDICT_PORT` mirror) and enforces participant NO-ADMIT at the media `mintToken` boundary via a NEW `JOIN_IDENTITY_GATE_PORT` (the `JOIN_CONSENT_GATE_PORT` mirror). Both ports ship with `ALLOWED` safe-default adapters (`RecordedIdentityVerdictAdapter` / `AllowAllJoinIdentityGateAdapter`) so every pre-existing test stays green; `VerifiedIdentityModule` repoints both via `useExisting`. No consumer service interface changes.

**Rationale.** Reusing the established gate seams means zero parallel authorization/admission code: the host checklist and the media boundary keep their existing shapes and simply consult a port. The safe defaults equal the exact pre-029 inline behavior, so a meeting without an `IDENTITY_CHECK` step is unaffected (FR-008).

**Alternatives rejected.** (a) A brand-new identity gate parallel to required steps — rejected: duplicates the 011 framework and risks a divergent verdict. (b) Editing `RequiredStepsService` / `MediaService` to inject the verification service directly — rejected: couples the consumers to this feature and would force an interface change; the port keeps them decoupled and acyclic.

---

## R2 — Two enforcement seams, ONE source of truth (`hasVerified`)

**Decision.** Both seams read the SAME `IdentityVerificationService` predicate so they can never disagree:
- The **participant NO-ADMIT gate** (`JoinIdentityGateAdapter`, behind `JOIN_IDENTITY_GATE_PORT`, consulted in `MediaService.mintToken` after `requireConsent`) calls `hasVerified(org, meeting, subjectKey)` — true iff a standing `VERIFIED` row exists for that specific subject.
- The **host required-step verdict** (`IdentityVerdictAdapter`, behind `IDENTITY_VERDICT_PORT`, consulted by `RequiredStepsService.evaluateVerdict`) calls `hasAnyVerified(org, meeting)` — true iff AT LEAST ONE subject on the meeting is `VERIFIED`.

Both read the same `identity_verification` table. The per-subject gate admits exactly the verified subject; the host may mark `IDENTITY_CHECK` satisfied once any required subject is verified (`source = 'IDENTITY_VERIFIED'`).

**Rationale.** A single predicate over a single table guarantees the two trust seams agree (the `HOST-SATISFY GATE` invariant). FR-001 is per-subject (each arriving party must itself be verified); FR-003 is "at least one required subject VERIFIED" for the host checklist — two reads of the same ledger, not two stores.

**Alternatives rejected.** (a) A cached/derived verdict the host satisfy uses while the gate uses live state — rejected: cache skew could admit an unverified subject or let the host bypass. (b) Per-subject host satisfy — rejected: out of scope per spec (per-arriving-subject enforcement lives at the media gate; the host checklist is meeting-level).

---

## R3 — The identity-proofing seam: a deterministic mock now, a live IDV vendor later

**Decision.** Identity is established through `IDENTITY_PROOFING_PORT` (`IdentityProofingPort.proof(input)`). The MVP binding is `MockIdentityProofingAdapter`: a DETERMINISTIC mock with NO live call and NO PII — the reserved challenge `MOCK_REJECT` (`MOCK_REJECT_CHALLENGE`) returns `{ verified: false, method: 'MOCK_REJECT', rejectedReason: 'MOCK_REJECT' }`; any other / null challenge returns `{ verified: true, method: 'MOCK_AUTO', rejectedReason: null }`. The input carries the subject key + an OPTIONAL PII-free `challenge` label only — never a document image/number/name. A later live IDV vendor swaps the adapter behind the UNCHANGED port (gated by `IDENTITY_PROOFING_LIVE_ENABLED`, default `false`).

**Rationale.** A deterministic mock lets the suite prove BOTH the VERIFIED and REJECTED branches with no live vendor or randomness (`identity-proofing-mock.spec.ts`). The port keeps the verification lifecycle stable when a real vendor attaches.

**Alternatives rejected.** (a) A random/heuristic mock — rejected: tests need determinism. (b) Live IDV now — rejected by the standing decision (no live external effect in dev/tests); deferred behind the port.

---

## R4 — `@Global` / cycle-break: acyclic by import direction + raw Prisma

**Decision.** `VerifiedIdentityModule` imports only `Auth/Rbac/Audit`. `TemplatesModule` and `MediaModule` import `VerifiedIdentityModule` and rebind their ports via `{ provide: <PORT>, useExisting: <RealAdapter> }`, keeping the safe-default adapter as the documented fallback. The real adapters (`IdentityVerdictAdapter`, `JoinIdentityGateAdapter`) need a meeting's `organizationId` (the join/verdict input has only `meetingId`), so the service exposes `organizationIdForMeeting(meetingId)` reading the raw global `PrismaClient` — the module imports NO consumer, so the graph stays acyclic without `forwardRef` or a `@Global` registry.

**Rationale.** Import direction (consumer → feature, never the reverse) plus reading meeting/verification state through the raw client breaks the cycle structurally. No `forwardRef`, no global registry.

**Alternatives rejected.** (a) `forwardRef` between the feature and `MediaModule`/`TemplatesModule` — rejected: fragile, and unnecessary once the feature reads raw Prisma. (b) Injecting `MediaService`/`TemplatesService` into the feature — rejected: creates the cycle the import direction avoids.

---

## R5 — Request-scope discipline: token-in-handler on the public surface

**Decision.** The participant verify/status surface is `@Public()`; the service verifies the 002 `guest_session` (then `meeting_host`) token in the handler via `TokenService`, resolves a subject principal `{ organizationId, meetingId, subjectKey, subjectType, … }`, validates the token's meeting matches the path `:meetingId` (and the guest's stored org matches the claim), and reads/writes via the raw global `PrismaClient` scoped by the resolved org — NEVER `TenantPrismaService`. A token that does not resolve, or whose meeting ≠ the path, → `403 INVALID_TOKEN`. The admin evidence read uses `@OrgScoped` + `@RequirePermission('consent:read')` and filters by the path `:orgId` the guard already proved.

**Rationale.** The public surface has no request actor for `TenantPrismaService` to bind; the token's org claim IS the tenant boundary, validated against stored state (the 004/012 precedent). Reusing `consent:read` for the admin read avoids inventing a new RBAC permission.

**Alternatives rejected.** (a) `TenantPrismaService` on the `@Public()` route — rejected: no request actor to scope it. (b) A new `identity:read` permission — rejected: the consent-evidence read plane already models exactly this (Owner/Admin/Auditor read evidence); reuse keeps the matrix small.

---

## R6 — Idempotency: the `@@unique` upsert anchor + `P2002`-safe ensure

**Decision.** Verification is idempotent on `@@unique([organizationId, meetingId, subjectKey])`. `verify()`: (1) loads any existing row — an already-`VERIFIED` row is returned UNCHANGED (no re-proof, no second event); (2) `ensurePending()` creates the `PENDING` row and emits `identity_verification.started` ONCE, catching a concurrent-create `P2002` to return the existing row (no duplicate event); (3) runs the proofing port; (4) performs the guarded `PENDING → VERIFIED | REJECTED` update and emits `verified` / `rejected`. The DB state-guard backstops any attempted revert.

**Rationale.** A duplicate verify for `(org, meeting, subject)` must return the same row with no duplicate audit events (FR-006). The `@@unique` + the `P2002` catch make this race-safe; the early-return on `VERIFIED` makes it cheap and event-clean.

**Alternatives rejected.** (a) Re-running proofing on every call — rejected: duplicate events + wasted vendor calls. (b) A separate idempotency-key table — rejected: the natural `(org, meeting, subject)` key already IS the identity of the verification.

---

## R7 — Default-deny posture at both seams

**Decision.** Both gates default-deny on any ambiguity. The media gate BLOCKS unless a meeting carries NO `IDENTITY_CHECK` step (then ALLOWED — FR-008) or the subject has a standing `VERIFIED` record; a `PENDING` / `REJECTED` / no-record subject is BLOCKED → `403 IDENTITY_REQUIRED` + `identity_verification.join_denied`, with NO credential minted. The host verdict returns `BLOCKED` (`source = 'IDENTITY_PENDING'`) until a subject is verified, so a host satisfy attempt is refused `403 REQUIRED_STEP_BYPASS_DENIED` and the step stays `PENDING`.

**Rationale.** FR-007: any ambiguity blocks at both the media-mint and the required-step-satisfy seams. The denial is audited (`join_denied`) and PII-free.

**Alternatives rejected.** (a) Fail-open when the verification state is unreadable — rejected: that is the bypass FR-007 forbids. (b) Letting the host satisfy with a PENDING subject — rejected: a silent skip of a required identity step.

---

## R8 — Append-only encoding at the data layer (no encryption-at-rest needed)

**Decision.** Identity-establishment integrity is enforced by the DB state-guard trigger (no revert from `VERIFIED`, no clearing of `verifiedAt`, no `DELETE`) rather than application logic alone. There is NO encryption-at-rest for this model because it stores NO secret and NO PII — only labels (`method`, `rejectedReason`) and ids. PII discipline is enforced structurally: the proofing input/result and the audit constructors carry no document/name fields.

**Rationale.** The trust property here is "a VERIFIED identity is only-forward and tamper-evident", which the DB trigger guarantees even against a direct SQL write. Encryption-at-rest is unnecessary when nothing sensitive is stored (data minimization, Article IV).

**Alternatives rejected.** (a) Application-only immutability — rejected: a stray raw update could revert a verdict; the DB guard is the backstop (proven by `identity-verification-immutability.spec.ts`). (b) Storing proofing artifacts encrypted-at-rest — rejected: no document/PII is stored at all (the strongest minimization).

---

## R9 — Audit emission: PII-free, no unaudited path

**Decision.** Add `IDENTITY_VERIFICATION_ACTIONS` to `@repo/shared/src/audit.ts` (`identity_verification.started | verified | rejected | join_denied`), typed constructors in `verified-identity/identity-verification-events.ts`, and `...IDENTITY_VERIFICATION_ACTIONS` in `AuditRecorder.KNOWN_ACTIONS`. `started` is emitted once on first `PENDING` creation; `verified` / `rejected` on the terminal transition; `join_denied` (target `Meeting`) on a media NO-ADMIT refusal. `status` GET self-reads are NOT audited. Constructor payloads carry only ids / `meetingId` / `subjectKey` / `status` / a PII-free `method` / a PII-free reason.

**Rationale.** FR-005: every state change (started/verified/rejected/join_denied) is audited PII-free through the hash-chained 009 recorder; the catalog-completeness test proves every action has a constructor and is in `KNOWN_ACTIONS`, so there is no silent gap.

**Alternatives rejected.** (a) Auditing the self-status read — rejected: a self-read is not a trust-relevant state change. (b) Including the proofing challenge / any document field in the event — rejected by PII discipline (the constructors structurally omit it; the catalog test asserts no `token`/`secret`/`document` substrings).
