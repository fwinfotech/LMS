# Implementation Plan: Minor & Guardian Consent

**Feature ID:** `036-minor-guardian-consent`
**Inputs:** `speckit-prompts/036-minor-guardian-consent/plan.md` · spec: `specs/036-minor-guardian-consent/spec.md`

> Implement per `.specify/memory/constitution.md`. Run the **Constitution Check** before Phase 0 research
> and re-check after Phase 1 design (record any deviation in Complexity Tracking).

This slice closes the minor/guardian gap 009 named explicitly. It adds date-of-birth capture, derived
minor detection against a tenant-raisable threshold (floor 18), verified guardian linkage, guardian
consent recorded through 009's append-only ledger, unconditional refusal of behavioural-ban categories for
minors, and auto-promotion-with-lapse on the birthday crossing — **reusing** `ConsentService`,
`ConsentLedgerPort`, `ConsentGateGuard`, `SubjectDataRegistry`, `CryptoShredPort` (009),
`ProfileService`/`UserProfile` (010), the 006 `POLICY_CATALOG`, and 008's `VerificationChallenge` shape,
rather than building any parallel store.

## Technical Context (fill all nine)

- **Language/Version:** TypeScript 5.9 strict (Node.js 24 LTS). *(Guardian-facing UI lands later with the
  consent UI surfaces 030/031 on React 19; no UI in this slice.)*
- **Primary Dependencies:** NestJS 11, Prisma 7 (`@prisma/adapter-pg`), `@nestjs/swagger`,
  `@repo/shared-kernel` (`Clock`/`IdGenerator`, `ConsentRequiredError`/`ValidationFailedError`/
  `ForbiddenError`/`NotFoundError`, `AuditRecordPort`). Consumes **009** `ConsentService` (`record`,
  `isGranted`, `listMine`), `ConsentGateGuard` + `@RequiresConsent`, `SubjectDataRegistry`,
  `CryptoShredPort`; **010** `ProfileService`/`UserProfile`; **006** `POLICY_CATALOG` + `PolicyRepository`;
  **008** `Principal` + the `VerificationChallenge` pattern. No new third-party dependency.
- **Storage:** PostgreSQL — new models `GuardianLink`
  (`@@unique(tenant_id, guardian_account_id, minor_account_id)`, read indexes on guardian and on minor) and
  `GuardianVerificationChallenge`; one new nullable column `user_profile.date_of_birth` (`@db.Date`).
  Guardian consents are rows in the **existing** `consent_record` (009, `subject_id = minor`), under 009's
  `append_only.sql` trigger — no new append-only table. Minor status is **computed on read**, never stored.
- **Testing:** Vitest — unit (`minor-status.domain`: age derivation, threshold floor, no-DOB handling;
  `assurance` ordering; banned-category mapping), integration (`minor-guardian.integration`: link request →
  challenge → confirm → guardian consent appended to the ledger → gate allows; revoke → gate refuses;
  export/erasure fan-out over the registry), invariants-gate
  (`minor-guardian.invariant`: behavioural-ban refusal even with a grant, guardian-consent-without-valid-link
  refusal, cross-tenant + cross-family isolation, lapse-on-promotion). Contract coverage via the shared
  OpenAPI emit.
- **Target Platform:** api (new NestJS `modules/minor-guardian`; extends `modules/users` profile +
  `modules/consent` gate wiring).
- **Project Type:** SpecKit "Web application" structure; this slice touches `apps/api` only (guardian UI is
  built later in the web/mobile surfaces).
- **Performance Goals:** guardian consent recorded + reflected in ward state p95 < 2s (SC-004); gate
  evaluation for a minor (link re-check + ban check + latest-grant) p95 < 200ms; minor-status read
  p95 < 100ms. Withdrawal/revoke takes effect on the very next gate evaluation (no cache lag, SC-004).
- **Constraints:** tenant isolation (IV) on every link/challenge/DOB/guardian-consent row; resource-scoped
  authz (V) — a guardian acts only on actively-linked wards (`not_your_ward` 403), a member edits only
  their own DOB; consent gate (VI) — DOB capture gated by `date_of_birth`, minor flows gated by guardian
  consent via the resolver, behavioural-ban categories refused unconditionally; append-only consent/audit
  (II/IX) — guardian consents are immutable `consent_record` entries; typed errors 403 (consent /
  verification / not-your-ward / banned) / 409 (invalid-state) / 422 (validation) / 404 (not-found);
  `Idempotency-Key` on link/consent POSTs; `/v1`; DOB stored as a calendar date (XV, no tz drift); no PII
  in logs/ledger/events.
- **Scale/Scope:** a minority of accounts are minors; a guardian links a handful of wards; guardian-consent
  writes are low-volume but gate evaluations for minors are on the hot path (every protected flow). Links +
  challenges are small tables; guardian consents grow the existing ledger (never shrinks).

## Constitution Check

- [x] Gate 1 (pre-research): no violations. Minor detection + lapse rules live in the domain
  (`MinorStatusService`, `GuardianConsentResolver`) not controllers (II); guardian consent is recorded
  through 009's append-only ledger and the no-PII-in-ledger + deny-when-absent invariants are honored, with
  behavioural-ban refusal as a new minor-protection invariant (II/VI); every query carries `tenant_id` and
  is cross-family scoped (IV/V); DOB is consent-gated and rides the existing export/erasure registry (VI);
  use cases are pure — Prisma behind ports, no HTTP/SQL/Redis in services (III/XII); typed errors + `/v1` +
  Idempotency-Key (X); OpenAPI-first client regen (XI); strict TS (XVII); DOB validated at the boundary,
  guardian-challenge tokens hashed (V/XVIII).
- [x] Gate 2 (post-design): re-checked. Deviations (numeric policy spec extends the string-enum
  `POLICY_CATALOG`; guardian-challenge delivered inline like 009's export/erasure rather than via a worker;
  lapse + minor-status derived on read instead of a birthday job; no `MinorPromotedToAdult` outbox event
  yet) recorded in Complexity Tracking — all are scope reductions / pattern-consistent choices, not
  constitution violations. The behavioural-ban-unconditional and guardian-consent-requires-valid-link rules
  are covered by the new invariant suite (Art. XX / Art. II).

## Design notes

- **data-model.md:** new entities `GuardianLink` (verified relationship, soft-delete, one-guardian→many-wards
  unique) and `GuardianVerificationChallenge` (single-use hashed token, mirrors 008); extend `UserProfile`
  with nullable `date_of_birth` (`@db.Date`); VOs `AgeThreshold` (floor 18, raise-only), `MinorStatus`
  (derived), `AssuranceLevel` (verified_contact floor), `BannedCategory`; read models `GuardianWardView`,
  `MinorStatusView`. Guardian consents reuse the 009 `consent_record` (subject = minor; guardian + assurance
  in sanitized evidence). Invariants: derived-status, threshold floor, unconditional ban, live-link +
  floor-evidence required, lapse-never-overwritten, no-cross-family, tenant isolation, append-only. Audit
  events `minor.dob_*`, `guardian.linked|link_revoked|consent_*`. One additive migration; no
  `migrations-extra` change (ledger trigger already covers `consent_record`).
- **contracts/:** extends `PATCH /v1/me/profile` (optional `dateOfBirth`, `date_of_birth`-gated);
  `GET /v1/me/minor-status`; `POST /v1/guardians/links` (+`/confirm`,`/revoke`),
  `GET /v1/guardians/wards`, `POST /v1/guardians/wards/{minorAccountId}/consents`. Typed errors 403
  (consent / guardian_verification_failed / not_your_ward / minor_banned_category) / 409 (invalid_state) /
  422 (validation) / 404; `Idempotency-Key` on non-idempotent POSTs. Internal: `MinorStatusService`,
  `GuardianConsentResolver`, registry provider/eraser, the three new policies. OpenAPI 3.1; regenerate
  `@repo/api-client`.
- **application:** `MinorStatusService` (`isMinor`, `assertNotMinor`, reading `minorAgeThreshold` via
  `PolicyRepository`); `GuardianLinkService` (`requestLink` → issue challenge, `confirmLink`, `revokeLink`,
  `listMyWards`); `GuardianConsentService` (`record` → verifies a fresh challenge + active link, rejects
  banned categories, then delegates to 009 `ConsentService.record` with guardian+assurance evidence);
  `GuardianConsentResolver` (`resolve` → `allowed|banned|guardian_consent_missing`, re-checking live link +
  floor evidence + lapse). DOB capture is added to 010's `ProfileService.updateMyProfile` behind a new
  `date_of_birth` purpose, mirroring the existing `contact_details` phone gate. All use cases pure;
  Clock/IdGenerator injected; one short transaction per write.
- **infrastructure:** `PrismaGuardianLinkRepository` + `PrismaGuardianChallengeRepository` implementing the
  domain ports; `GuardianContactChallengeSender` (delivers the one-time token to the guardian's verified
  contact — inline today, mirroring 009's inline fulfilment; worker delivery is a follow-up);
  `MinorGuardianDataProvider`/`MinorGuardianDataEraser` registered into the 009 `SubjectDataRegistry` at
  module init. Guardian consents persist through the existing `PrismaConsentLedger`.
- **presentation:** thin `GuardianController` + the `GET /v1/me/minor-status` handler on the profile
  controller; class-validator DTOs (`whitelist`/`forbidNonWhitelisted`); `JwtAuthGuard` + principal-scoped
  ward ownership; `@AdultsOnly()` guard delegating to `MinorStatusService`; `Idempotency-Key` on the POSTs.
  The 009 `ConsentGateGuard` is extended to consult `GuardianConsentResolver` for minor subjects.
- **frontend:** none in this slice — DOB-at-registration UI, the guardian dashboard, and the "my child's
  consent" view ship with the consent/profile UI surfaces (030/031) over `@repo/api-client` +
  `@repo/design-tokens`/`ui-*`, localized + a11y.
- **observability:** append-only audit for `minor.dob_*` / `guardian.*`; log fields carry refs
  (`guardianRef`/`minorRef`/`purpose`/`linkId`) — never DOB, never the underlying PII; resolver decisions
  (`allowed|banned|guardian_consent_missing`) tagged on the gate span for the deny-rate SLO signal.
- **quickstart.md:** record a child's DOB (consent-gated), see derived minor status, link a guardian and
  confirm the challenge, grant guardian consent and watch a gated flow flip deny→allow, attempt a
  banned-category flow and see it refused even with a grant, withdraw/revoke and see immediate deny, then
  export + erase and confirm DOB/links scrub while the ledger/audit survive.

## Complexity Tracking (deviations)

| Deviation | Why necessary | Simpler alternative rejected because |
|---|---|---|
| `minorAgeThreshold` is a **numeric, `min:18`** policy, extending 006's string-enum `POLICY_CATALOG` (`allowed` list) with a bounded-numeric spec | The threshold is raise-only above 18, an open numeric range a fixed `allowed` list can't express (Clarification Q2) | A separate per-tenant `minor_policy` table duplicates 006's configuration surface; extending the catalog with a numeric validator keeps one config home |
| Guardian-contact challenge delivered **inline in the API** rather than via a BullMQ worker | Matches 009's current inline export/erasure posture; ships the slice before worker wiring is consumed here; the same sender a worker would call is used | A full worker path adds infra without changing observable behavior for this MVP; documented follow-up |
| Minor status **and** guardian-consent lapse are **derived on read**, no birthday job and no stored `is_minor` flag | Derivation is always-consistent against "today" + the current threshold and is fail-closed by construction; the spec mandates not-stored-as-truth status and lapse-never-overwritten (FR-002/FR-013) | A daily birthday job writing withdrawal rows mutates intent the subject never expressed and risks staleness between ticks; deriving avoids both |
| No `MinorPromotedToAdult` outbox event in this release | Lapse is enforced by the resolver with no consumer needed today; the re-consent *notification* has no subscriber yet | Emitting an event no one consumes adds outbox surface for no benefit; added when notifications subscribes (follow-up) |
| Guardian identity stored in the ledger `evidence` (hashed) + cleartext only in `guardian_link`, no new ledger column | Reuses 009's append-only `consent_record` + `sanitizeEvidence` no-raw-PII invariant; the live link is the re-checkable source of truth | A new `guardian_consent_record` table is the parallel ledger the spec forbids; widening `consent_record` with a cleartext guardian column would put PII in the immutable ledger |
| Adults-only gating is a single binary minor/adult check (`@AdultsOnly()`), no content age-rating catalog | FR-008 only requires a recognised minor cannot reach an adults-only feature; one derived status suffices | A per-feature age-rating catalog is broader than any consumer in this slice; deferred |
