# Phase 0 Research: Crisis Safety (031)

Every design decision the shipped 031 feature actually took, with rationale and the alternative
rejected. Inputs: spec.md Clarifications + Non-Functional constraints, plan.md (Reuse-vs-new,
Constitution check, Risks), and the merged code under `apps/api/src/crisis` + the additive media
seam. No `NEEDS CLARIFICATION` remains.

Conventions reused from the scaffold (so we do not rediscover them):

- The **additive-gate-before-mintToken** seam in media (`JOIN_CONSENT_GATE_PORT` /
  `JOIN_IDENTITY_GATE_PORT` precedent): a port owned by `MediaModule` with a safe default, consulted
  inside `mintToken` after `requireConsent` / `requireVerifiedIdentity`, the `mintToken` response
  shape UNCHANGED.
- The **@Public token-in-handler** participant plane (004/012/027/028/029): a `@Public()` controller
  verifies the 002 `meeting_host` / `guest_session` token in-body via `TokenService` and reads/writes
  through the **raw global `PrismaClient`** scoped by the token's `org` claim — never `@OrgScoped`,
  never request-scoped `TenantPrismaService`.
- Typed audit emission: a `*-events.ts` constructor set + a `*_ACTIONS` registry in
  `@repo/shared/src/audit.ts`; `AuditRecorder.KNOWN_ACTIONS` must spread the new registry or every
  emit throws "Unknown audit action".
- Append-only ledgers: a `@@map` table + `no_update`/`no_delete` `BEFORE` triggers calling
  `audit_append_only()` (the `consent_record` precedent), pasted into the migration tail and mirrored
  in `migrations-extra/append_only.sql`.
- Cross-feature seams are PORTS with a default adapter, rebound by importing the owning module via
  `useExisting`.

---

## R1 — Reuse-vs-new: a sibling `CrisisModule`, NOT an extension of Media/Templates

**Decision.** Crisis safety is its **own** `apps/api/src/crisis` module (a 012/029-style sibling):
two controllers (`crisis-session` @Public, `crisis-admin` @OrgScoped), three services
(`crisis-safety`, `crisis-escalation`, `crisis-admin`), DTOs, mappers, the notify port, and the real
readiness gate adapter. `CrisisModule` imports ONLY `AuthModule` / `RbacModule` / `AuditModule`.
The two new Prisma models, two enums, two `RequiredStepType` values, the `CRISIS_ACTIONS` audit
registry, and `crisis-events.ts` are owned here; the only ADDITIVE touches outside the module are the
media seam (R3), the THERAPY template seed + `required-steps.service` step-type widening, and the
`Organization`/`Meeting` back-relations.

**Rationale.** The feature OWNS tele-therapy crisis safety; keeping it a sibling module keeps the
media admission path and the templates machinery unchanged in interface (Article XI), and keeps the
import graph acyclic (R2). Reuses, does not redefine: the required-step materialization, the host
checklist, the @Public/@OrgScoped controller templates, the `audit_append_only` trigger, the
`AuditRecorder`, and the existing RBAC permissions.

**Alternative rejected.** Bolting the capture/escalation onto `MediaModule` or `TemplatesModule` —
rejected: it would couple the duty-of-care domain to the SFU admission code and the template engine,
reshape frozen interfaces, and risk an import cycle.

---

## R2 — The @Global cycle-break: the gate port is owned by MediaModule, not CrisisModule

**Decision.** The `CRISIS_READINESS_GATE_PORT` symbol, its interface, and its safe-default
`AllowAllCrisisReadinessGateAdapter` live in **`apps/api/src/media/crisis-readiness-gate.port.ts`**
(owned by `MediaModule`). `CrisisModule` provides ONLY the real `CrisisReadinessGateAdapter`
(exported). `MediaModule` imports `CrisisModule` and rebinds
`{ provide: CRISIS_READINESS_GATE_PORT, useExisting: CrisisReadinessGateAdapter }`. The dependency
arrow points ONE way: **Media → Crisis**, never the reverse — `CrisisModule` imports no consumer.

**Rationale.** If the port symbol lived in `CrisisModule` and Media depended on it while Crisis's
real adapter needed media state, the modules would cycle. Owning the port in `MediaModule` (the
consumer) and exporting only the adapter from `CrisisModule` (the provider) keeps the graph acyclic.
The real adapter reads meeting / required-step state through `CrisisSafetyService` against the raw
`PrismaClient`, so it never imports `MediaModule` — acyclic by construction.

**Alternative rejected.** Defining the port in `CrisisModule` and having Media import the symbol from
there — rejected: creates the Media↔Crisis cycle the plan's risk list calls out.

---

## R3 — The media seam: an additive gate, the mintToken response unchanged (Article XI)

**Decision.** `MediaService.mintToken` calls a new private `requireCrisisReadiness(principal,
correlationId)` AFTER its existing `requireConsent` (and `requireVerifiedIdentity`). It consults
`CRISIS_READINESS_GATE_PORT.evaluateForJoin({ meetingId, occurrenceId, resolvedIdentityKey,
isHostToken })`:

- a `BLOCKED` verdict records `crisis.readiness_blocked` (PII-free) and throws
  **403 `CRISIS_SAFETY_REQUIRED`** BEFORE any credential is minted (default-deny);
- the HOST token is NEVER gated (the real adapter returns ALLOWED for `isHostToken`);
- a meeting with no unsatisfied LOCATION/EMERGENCY_CONTACT step (a non-therapy meeting, or the
  safe-default adapter) returns ALLOWED.

The `mintToken` response shape and the media data model are UNCHANGED (Article XI).

**Rationale.** This mirrors the `JOIN_IDENTITY_GATE_PORT` additive precedent byte-for-byte: 004 had
no crisis seam, so the smallest additive change is a port consulted at the admission boundary. The
backward-compat guarantee (empty unsatisfied set ⇒ ALLOWED) keeps the entire media suite green —
proven by `NON-THERAPY-NEVER-GATED`.

**Alternative rejected.** Editing 004's `MediaService` to query crisis state directly — rejected:
threads a hard dependency into a frozen service and couples media to the crisis schema. The port
keeps 004 swappable and the safe default keeps pre-031 meetings ungated.

---

## R4 — The @Public participant plane: token-in-handler + raw PRISMA, never request-scope

**Decision.** `CrisisSessionController` is `@Public()`. `CrisisSafetyService.resolvePrincipal(token,
expectedMeetingId)` verifies a `guest_session` (then a `meeting_host`) token in-handler via
`TokenService`, loads the `GuestIdentity` / `Meeting` against the raw `PrismaClient`, asserts the
token's `org` claim matches the row and the token's meeting ref matches the path `meetingId`, and
returns a `CrisisPrincipal` (`organizationId`, `meetingId`, `occurrenceId`, `subjectKey`,
`subjectAccountId`, `isHostToken`, `actor`). Any mismatch → **403 `INVALID_TOKEN`**. Capture +
escalation read/write only with that resolved `organizationId`.

**Rationale.** The participant has no org membership, so `@OrgScoped` / request-scoped
`TenantPrismaService` do not apply. The 004/012/027/028/029 split is the established discipline:
verify the session token in-handler and scope by its `org` claim against the raw client. This avoids
the request-scope trap the plan's risk list flags (a request-scoped Prisma on a @Public route has no
tenant context).

**Alternative rejected.** Putting the capture surface behind `@OrgScoped` / `TenantPrismaService` —
rejected: a patient/guest has no membership; the route must be public and self-authenticating via the
session token.

---

## R5 — Default-deny escalation: host session token OR @OrgScoped consent:manage only (FR-005)

**Decision.** A `CrisisEvent` may be written by exactly two principals:

- the **@Public host plane** — `CrisisEscalationService.escalateFromSession` resolves the principal
  and refuses with **403 `PERMISSION_DENIED`** unless `principal.isHostToken` (a participant/guest
  token cannot escalate);
- the **@OrgScoped admin plane** — `CrisisAdminController.escalate` is
  `@RequirePermission('consent:manage')`; the guard chain proves the membership + permission, then
  `escalateFromAdmin` re-checks the meeting belongs to the path org (a foreign meeting → 404).

No new RBAC permission was added: the admin register read reuses `consent:read`
(Owner/Admin/Auditor) and the admin-on-behalf escalation reuses `consent:manage` (Owner/Admin), so
`rbac.test.ts` is unchanged.

**Rationale.** Duty-to-warn evidence must be attributable and host/staff-authored. Reusing the
consent RBAC permissions keeps the authorization model single (Article VI) and the matrix test green.
Proven by `DEFAULT-DENY-ESCALATE` (a guest is 403 + no row written).

**Alternative rejected.** A new `crisis:manage` permission — rejected: it would expand the RBAC
matrix (and break `rbac.test.ts`) for a capability that consent-management roles already model.

---

## R6 — Idempotency: capture upsert + escalation double-tap guard (Article XII)

**Decision.** Two independent idempotency mechanisms:

- **Capture** is an idempotent **upsert** on `PatientSafetyContext (meetingId, subjectKey)` — a
  second POST returns the same row id (no duplicate); the `@@unique` enforces exactly one context per
  subject. A capture supplies only its own columns, preserving the other capture's fields.
- **Escalation** carries an optional `idempotencyKey`. A `CrisisEvent (meetingId, idempotencyKey)`
  `@@unique` makes a double-tap raise `P2002`; `CrisisEscalationService.write` catches it, re-reads
  the existing row, and returns it unchanged — **no second row, no second audit, no second notify**.
  Without a key each escalate is a distinct row (Postgres nulls are distinct).

**Rationale.** Capture and escalation are both retry-prone client actions (a flaky network, a
double-tap on the crisis button). Article XII demands safe retry; the upsert + the unique-key catch
deliver it deterministically. Proven by `IDEMPOTENT-CAPTURE` and `IDEMPOTENT-ESCALATE`.

**Alternative rejected.** Trusting the client not to double-submit / a "create-only" capture —
rejected: a second capture would 409 or duplicate; the upsert is the clean idempotent shape.

---

## R7 — Append-only evidence, mutable safety context (encryption-at-rest deferred)

**Decision.** `CrisisEvent` is the duty-to-warn evidence ledger and is **append-only** — DB-hardened
`crisis_event_no_update` / `crisis_event_no_delete` `BEFORE` triggers call the shared
`audit_append_only()` (the `consent_record` precedent), so UPDATE/DELETE are rejected at the database
regardless of the application path. `PatientSafetyContext` is deliberately **mutable** (the
`subject_age_profile` precedent — an idempotent upsert) and has NO trigger. The PII (location text,
contact phone/name, responder note) is stored in plaintext columns on the row (retained for the
clinician) but is structurally excluded from audit; **no column-level encryption-at-rest** was added
in 031 (the spec flags DPDP erasure-registration of the safety-context PII linkage as an out-of-scope
follow-up to 020/021).

**Rationale.** Evidence must be tamper-evident → DB-enforced append-only. The safety context is a
working capture the patient may correct in a second call → mutable. PII-at-rest hardening for the
crisis surface is a named follow-up, not in this slice. Proven by `CRISIS-EVENT-APPEND-ONLY`.

**Alternative rejected.** Making `PatientSafetyContext` append-only too — rejected: it must accept a
two-call capture and corrections; an append-only context would force a new row per field.

---

## R8 — The CRISIS_NOTIFY_PORT: a mock adapter now, live paging deferred to 025 (FR-008)

**Decision.** On a newly-created escalation the service invokes `CRISIS_NOTIFY_PORT.notifyDutyOfficer`
with a PII-free input (`organizationId`, `meetingId`, `crisisEventId`, `subjectKey`, `escalationKind`,
`severity`, `correlationId`). The bound `NoopCrisisNotifyAdapter` records ONLY the attempt
(`{ attempted: true }`) — NO live SMS/page, NO PII. The escalation result echoes `notifyAttempted`.
A live duty-officer paging adapter rebinds the port with NO interface change (binds to the 025
multichannel plane later); an idempotent re-escalation does NOT re-notify.

**Rationale.** The standing decision is no live external sends in dev/tests; the port keeps the live
adapter a drop-in swap (the `FILE_LINK_PORT` / identity-proofing precedent) while the escalation
record + audit are real today.

**Alternative rejected.** Wiring a live SMS/paging provider now — rejected by the standing media/
external-send reality (mock adapters only; live binding deferred to 025).

---

## R9 — Audit emission: four PII-free actions through the unchanged AuditRecorder (FR-007)

**Decision.** `@repo/shared/src/audit.ts` gains `CRISIS_ACTIONS = ['crisis.location_captured',
'crisis.emergency_contact_captured', 'crisis.readiness_blocked', 'crisis.escalated']`
(+ `CrisisAction` type, `| CrisisAction` in `AuditEventInput.action`);
`AuditRecorder.KNOWN_ACTIONS` spreads it. Typed constructors in
`apps/api/src/audit/crisis-events.ts` (mirroring `consent-events.ts`) build each event so the
parameter shape STRUCTURALLY excludes the PII the `FORBIDDEN_KEY` scrub does not catch — the
location text, the contact name/phone, the responder note. Only ids / subjectKey / stepType /
escalationKind / severity / `requiredStepSatisfied` / `reason` / `emergencyServicesContacted` facts
are carried. `location_captured` / `emergency_contact_captured` / `readiness_blocked` target the
`Meeting`; `escalated` targets the `CrisisEvent`.

**Rationale.** Article XIV: every trust-relevant state change is audited through the 009 hash-chained
store, with no parallel store and no PII in the trail. Structural exclusion (not just scrubbing) is
the strongest guarantee. Proven by `AUDIT-PII-FREE`.

> **Naming note (spec → shipped):** the spec/plan call the registry `CRISIS_SAFETY_ACTIONS`; the
> shipped registry is named **`CRISIS_ACTIONS`** (the four action strings are identical). The
> spec-text name is the only discrepancy.

**Alternative rejected.** A free-form payload that the scrub trims — rejected: a typo could leak PII;
the typed constructor makes a PII column un-passable.

---

## R10 — Default-deny posture summary

**Decision.** Every crisis surface is closed by default:

- a participant cannot mint a media token until BOTH safety steps are satisfied (the gate BLOCKS);
- the HOST is the only un-gated joiner (must triage), enforced by `isHostToken`;
- only a host session token or an `@OrgScoped consent:manage` actor may escalate;
- the admin register reads only the path org's rows (a foreign `:orgId` → empty / 404);
- an invalid/foreign session token → 403 `INVALID_TOKEN`.

**Rationale.** Default-deny is the constitutional posture (Articles VI/VII); each closed surface is
backed by a loudly-named invariant test.

**Alternative rejected.** An allow-by-default capture/escalation surface with after-the-fact checks —
rejected: a duty-of-care feature must fail closed.
