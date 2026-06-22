# Quickstart: Crisis Safety (031)

How to exercise feature 031 locally against the REAL endpoints. There is **no live SFU** and **no
live paging** — the `CRISIS_NOTIFY_PORT` is the `NoopCrisisNotifyAdapter` (records the attempt only).
References [data-model.md](./data-model.md) and [contracts/](./contracts/); does not duplicate field
lists or implementation bodies.

## Prerequisites

- Postgres dev cluster up on `localhost:5434` (see `memory/local-db-setup.md`).
- From repo root: `pnpm install` (regenerates the Prisma client).
- `DATABASE_URL=postgresql://videomeet:videomeet@localhost:5434/videomeet` for DB-hitting commands.

## 1. Apply the additive migration

```bash
pnpm --filter @repo/database migrate:dev -- --name 031_crisis_safety
```
Adds `PatientSafetyContext` (mutable) + `CrisisEvent` (append-only), the `CrisisEscalationKind` /
`CrisisSeverity` enums, the `LOCATION` / `EMERGENCY_CONTACT` `RequiredStepType` values, the
`Organization`/`Meeting` back-relations, and (in the migration tail) the two `crisis_event`
append-only triggers. Verify it is additive:
```bash
pnpm --filter @repo/database exec prisma migrate status
```

## 2. Regenerate the API contract + client

```bash
pnpm --filter @repo/api-client generate   # runs openapi:emit first, then regenerates schema.ts
```
The participant + admin crisis surfaces appear in `apps/api/openapi.json`; frontends consume the
regenerated `@repo/api-client` only (Article XIX). Commit `packages/api-client/src/schema.ts`.

## 3. Set up a THERAPY-template (crisis-gated) meeting

A meeting is crisis-gated when it carries `LOCATION` + `EMERGENCY_CONTACT` `MeetingRequiredStep` rows
(materialized PENDING by the THERAPY template, or seeded directly as in `crisis.spec.ts`). Admit a
participant (OPEN auto-admit) to obtain a `guest_session` token; obtain a `meeting_host` token for the
clinician. All crisis routes take the 002 session token **in the request body** (`sessionToken`), not
an `Authorization` header.

## 4. Participant safety capture — US1 (`@Public`, gates the join)

Before joining, the patient supplies both pieces of safety info. Each capture is an idempotent upsert
and flips the matching required step PENDING→SATISFIED.

1. `POST /session/{meetingId}/crisis/location`
   `{ sessionToken, physicalLocationText, correlationId? }`
   → `200` `SafetyContextResultDto` `{ safetyContextId, meetingId, subjectKey, hasLocation: true,
   hasEmergencyContact: false, allSatisfied: false }`. Records `crisis.location_captured` (PII-free).
2. `POST /session/{meetingId}/crisis/emergency-contact`
   `{ sessionToken, emergencyContactName, emergencyContactPhone, emergencyContactRelationship?,
   correlationId? }`
   → `200` with `hasEmergencyContact: true`, `allSatisfied: true`. Records
   `crisis.emergency_contact_captured`.
3. Re-POST `location` with the same token → the **same** `safetyContextId` (idempotent upsert; no
   duplicate row — `IDEMPOTENT-CAPTURE`).

## 5. The media join gate — US2 (the participant cannot mint until both captured)

The crisis gate sits inside `mintToken` (after consent/identity), so exercise it via the media token
mint with the `guest_session` token:

1. Before any capture: mint a media token → **403** `{ code: 'CRISIS_SAFETY_REQUIRED' }`; NO
   `MediaSession` is created; records `crisis.readiness_blocked` (PII-free,
   `unsatisfiedStepTypes: ['LOCATION','EMERGENCY_CONTACT']`).
2. After `location` only: still **403 `CRISIS_SAFETY_REQUIRED`** (EMERGENCY_CONTACT outstanding).
3. After both captures: the mint **succeeds (`201`, `mediaToken`)** — the gate lifts once both steps
   are SATISFIED (`CRISIS-SAFETY-GATES-PARTICIPANT`).
4. **HOST is never gated:** mint with the `meeting_host` token with no captures at all → **`201`**
   (the clinician must join to triage — `HOST-NEVER-GATED`).
5. **Non-therapy is never gated:** a meeting WITHOUT the LOCATION/EMERGENCY_CONTACT steps mints
   normally (`NON-THERAPY-NEVER-GATED` — backward-compat).

## 6. One-tap escalation — US3 (`@Public` host plane, append-only, default-deny)

`POST /session/{meetingId}/crisis/escalate`
`{ sessionToken, escalationKind, severity, subjectKey?, note?, idempotencyKey?, correlationId? }`
where `escalationKind ∈ {DUTY_TO_WARN, SAFETY_CONCERN, EMERGENCY_SERVICES_CONTACTED, SELF_HARM_RISK}`
and `severity ∈ {LOW, MEDIUM, HIGH, CRITICAL}`.

1. With a **HOST** token → **`201`** `CrisisEventResultDto` `{ crisisEventId, meetingId, subjectKey,
   escalationKind, severity, notifyAttempted: true, createdAt }`. Records `crisis.escalated`
   (PII-free — never the `note`); invokes the `NoopCrisisNotifyAdapter`.
2. With a **participant/guest** token → **403** `{ code: 'PERMISSION_DENIED' }`; no `CrisisEvent`
   row is written (`DEFAULT-DENY-ESCALATE`).
3. Repeat with the same `idempotencyKey` → the **same** `crisisEventId` (no duplicate, no second
   audit/notify — `IDEMPOTENT-ESCALATE`).
4. Attempt `UPDATE`/`DELETE` on the row at the DB → both rejected (`CRISIS-EVENT-APPEND-ONLY`).

## 7. Admin safety register — US4 (`@OrgScoped`, PII-free)

Reads reuse the consent RBAC permissions (no new permission):

1. `GET /orgs/{orgId}/crisis-events` (`consent:read` — Owner/Admin/Auditor) → `200`
   `CrisisRegisterDto` `{ events: CrisisRegisterEntryDto[] }`, newest-first, PII-free
   (ids / subjectKey / kind / severity / escalatedByAccountId / createdAt only).
2. `GET /orgs/{orgId}/meetings/{meetingId}/crisis-events` (`consent:read`) → the same shape, scoped
   to one meeting.
3. `POST /orgs/{orgId}/meetings/{meetingId}/crisis-events` (`consent:manage` — Owner/Admin) → record
   an escalation on behalf; same `EscalateDto` body, returns `CrisisEventResultDto`.
4. **Tenant isolation:** org B's owner reading org A's register → **403/404**; org B's own register
   never contains org A's events (`TENANT-ISOLATION`).

## 8. Audit completeness + PII-freeness

Confirm each crisis action wrote a `crisis.*` audit event and that **no** location text / phone /
name / responder note appears in ANY crisis.* payload (`AUDIT-PII-FREE`). The four actions:
`crisis.location_captured`, `crisis.emergency_contact_captured`, `crisis.readiness_blocked`,
`crisis.escalated` (registered as `CRISIS_ACTIONS` in `@repo/shared/src/audit.ts`).

## 9. Run the gates

```bash
DATABASE_URL=postgresql://videomeet:videomeet@localhost:5434/videomeet \
  pnpm -r typecheck && pnpm -r lint && pnpm -r test && pnpm -r build
```
The feature's invariant suite is `apps/api/test/crisis.spec.ts` (the eight loudly-named invariants).
