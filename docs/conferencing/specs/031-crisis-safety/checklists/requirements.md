# Requirements Checklist: Tele-Therapy Crisis Safety (031)

**Purpose**: Trace every functional requirement and success criterion in [spec.md](../spec.md) to
its SHIPPED implementation and the loudly-named safety-invariant test that proves it. This is a
**reverse-documentation** checklist: the feature is built + merged to `main`, so every item is
**DONE/shipped**.
**Feature**: [spec.md](../spec.md) · **Tests**: `apps/api/test/crisis.spec.ts` (the eight invariants)

## Content Quality

- [x] No implementation details leak into the spec (behavior + named seams only)
- [x] Focused on duty-of-care / telemedicine-emergency user value
- [x] All mandatory sections present (Why, User Stories, FRs, NFRs, Out of Scope, Success Criteria)

## Requirement Completeness

- [x] No [NEEDS CLARIFICATION] markers remain (the three Clarifications are resolved + shipped)
- [x] Requirements are testable and unambiguous
- [x] Success criteria are measurable and technology-agnostic
- [x] Scope is clearly bounded (the Out-of-Scope follow-ups are documented, not built)

---

## Functional requirements → shipped + proving invariant

| FR | Requirement (abridged) | Status | Shipped in | Proving invariant (test) |
| --- | --- | --- | --- | --- |
| **FR-001** | THERAPY template `requiredSteps` gains `LOCATION` + `EMERGENCY_CONTACT`; materialize PENDING | DONE | `RequiredStepType` enum + `templates.seed.ts` (`['INTAKE','CONSENT','LOCATION','EMERGENCY_CONTACT']`) + `required-steps.service.ts` | `CRISIS-SAFETY-GATES-PARTICIPANT` (seeds PENDING steps, asserts both end SATISFIED) |
| **FR-002** | `PatientSafetyContext` captures location + emergency contact per `(meeting, subjectKey)`; idempotent upsert; flips the step PENDING→SATISFIED | DONE | `PatientSafetyContext` model (`@@unique([meetingId,subjectKey])`); `CrisisSafetyService.captureLocation` / `captureEmergencyContact` / `upsertContext` / `satisfyStep` | `IDEMPOTENT-CAPTURE` (second capture = same row, exactly one context row) + `CRISIS-SAFETY-GATES-PARTICIPANT` (the flip) |
| **FR-003** | A PARTICIPANT `mintToken` is refused 403 `CRISIS_SAFETY_REQUIRED` while a LOCATION/EMERGENCY_CONTACT step is unsatisfied; a HOST is never gated; non-therapy never gated | DONE | media `requireCrisisReadiness` + `CRISIS_READINESS_GATE_PORT` (real `CrisisReadinessGateAdapter`); `unsatisfiedSafetySteps` | `CRISIS-SAFETY-GATES-PARTICIPANT` (403 until both, then mints) + `HOST-NEVER-GATED` + `NON-THERAPY-NEVER-GATED` |
| **FR-004** | One-tap escalation writes an append-only `CrisisEvent{escalationKind,severity,subjectKey?,snapshots,note?}`; UPDATE/DELETE DB-rejected | DONE | `CrisisEvent` model + `crisis_event_no_update`/`no_delete` triggers (`append_only.sql`); `CrisisEscalationService.write` (snapshots `safetyContextId`) | `CRISIS-EVENT-APPEND-ONLY` (UPDATE + DELETE both reject; row unchanged) |
| **FR-005** | Default-deny: only a host session token or an `@OrgScoped consent:manage` actor may escalate | DONE | `escalateFromSession` (`isHostToken` guard → 403 `PERMISSION_DENIED`); `CrisisAdminController` `@RequirePermission('consent:manage')` | `DEFAULT-DENY-ESCALATE` (a guest token → 403, no row written) |
| **FR-006** | Tenant isolation: every row `organizationId`-scoped; cross-org access is NOT_FOUND/empty | DONE | `organizationId` on both models; `CrisisAdminService.listForOrg`/`listForMeeting` (raw client scoped by path `:orgId`); `escalateFromAdmin` foreign-meeting → 404 | `TENANT-ISOLATION` (org B → 403/404 on org A; B's own register empty of A's events) |
| **FR-007** | Audit `crisis.location_captured` / `_emergency_contact_captured` / `_readiness_blocked` / `_escalated` — PII-free (no location text/phone/name/note) | DONE | `CRISIS_ACTIONS` (`@repo/shared/src/audit.ts`) + typed `crisis-events.ts` constructors (structurally omit PII); `crisis.mappers.ts` PII-free projection | `AUDIT-PII-FREE` (haystack of all crisis.* events excludes the location text, phone, name, note) |
| **FR-008** | (Follow-up, flagged) `CRISIS_NOTIFY_PORT` mocked in dev; live paging binds to 025 later | DONE (mock) | `crisis-notify.port.ts` (`CRISIS_NOTIFY_PORT` + `NoopCrisisNotifyAdapter`, records the attempt only) | Exercised via `escalate` (response `notifyAttempted: true`); live paging intentionally deferred |

## Non-functional / constraint requirements → shipped

| Constraint | Status | Shipped in |
| --- | --- | --- |
| `@Public` capture uses the 002 session token verified in-handler + raw PRISMA (no request-scope) | DONE | `CrisisSessionController` (`@Public`) + `CrisisSafetyService.resolvePrincipal` (raw `PRISMA`, org-claim scoped) |
| Append-only via `audit_append_only()` trigger (consent_record precedent) | DONE | `migrations-extra/append_only.sql` `crisis_event_no_update`/`no_delete` |
| No new RBAC permission (reuse `consent:read`/`consent:manage`) → `rbac.test.ts` unchanged | DONE | `CrisisAdminController` `@RequirePermission('consent:read' | 'consent:manage')` |
| No live SFU dependency; control-plane only | DONE | the gate is consulted inside `mintToken`; no live LiveKit call; tests use the booted Nest app only |

## Success criteria → shipped + proving invariant

| SC | Criterion | Status | Proving invariant (test) |
| --- | --- | --- | --- |
| SC-1 | A therapy participant cannot mint a media token until safety captured; a non-therapy participant is unaffected (no media-test regression) | DONE | `CRISIS-SAFETY-GATES-PARTICIPANT` + `NON-THERAPY-NEVER-GATED` |
| SC-2 | A `CrisisEvent` is append-only, tenant-isolated, audited, default-deny | DONE | `CRISIS-EVENT-APPEND-ONLY` + `TENANT-ISOLATION` + `AUDIT-PII-FREE` + `DEFAULT-DENY-ESCALATE` |
| SC-3 | Gate-green (`typecheck && lint && test && build`); openapi + api-client regenerated | DONE | merged on `main` (gate green); contract regenerated |

## Audit actions added

| Action | Registered as | Constructor |
| --- | --- | --- |
| `crisis.location_captured` | `CRISIS_ACTIONS` | `CrisisEvents.locationCaptured` |
| `crisis.emergency_contact_captured` | `CRISIS_ACTIONS` | `CrisisEvents.emergencyContactCaptured` |
| `crisis.readiness_blocked` | `CRISIS_ACTIONS` | `CrisisEvents.readinessBlocked` |
| `crisis.escalated` | `CRISIS_ACTIONS` | `CrisisEvents.escalated` |

## Clarifications (assumed in spec) → as shipped

- [x] Location is free-text (NOT geocoded) — `PatientSafetyContext.physicalLocationText: String`.
- [x] One `PatientSafetyContext` per `(meeting, subjectKey)` — a guest and an account participant
  each get their own row (the `@@unique`; `subjectKey` = `guest:<id>` | `acct:<id>`).
- [x] Escalation may be whole-room (`subjectKey` null) or patient-targeted (`subjectKey` set).

## Notes

- **Naming discrepancy (spec vs shipped):** spec.md / tasks.md call the audit registry
  `CRISIS_SAFETY_ACTIONS`; the shipped registry in `@repo/shared/src/audit.ts` is named
  **`CRISIS_ACTIONS`** (the four action strings are identical). Documented in
  [research.md](../research.md) R9.
- **The gate port is owned by `MediaModule`** (not `CrisisModule`) to break the Media↔Crisis cycle;
  `CrisisModule` exports only the real `CrisisReadinessGateAdapter`, which `MediaModule` rebinds via
  `useExisting` — see [research.md](../research.md) R2.
- **Validation record:** all FR/SC items above are backed by a loudly-named invariant in
  `apps/api/test/crisis.spec.ts`; the eight invariants are the file's documented critical path.
