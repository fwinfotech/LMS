# Phase 1 — Data Model: Crisis Safety (031)

All changes are **additive** to `packages/database/prisma/schema.prisma`. **No existing
model is altered** except `Organization` and `Meeting`, which gain additive back-relations
only, and the `RequiredStepType` enum, which gains two new values. One versioned migration
(`20260620141719_031_crisis_safety`). Conventions match the existing schema: uuid PK
`@default(uuid())`, `organizationId String` tenant column + `Organization` relation,
`@@index([organizationId, …])`, `createdAt`/(`updatedAt`), `@@map` snake_case table names,
and PII columns retained on the row but NEVER copied into an audit payload.

**Tenant scoping rule (Article VII).** Every owned model carries `organizationId`. The crisis
surfaces are read/written through the **raw global `PrismaClient`** (the `PRISMA` token), always
scoped by the org claim resolved in-handler — never a client-asserted org id:

- the `@Public` participant surface scopes by the **002 session token's `org` claim**
  (verified in-handler by `CrisisSafetyService.resolvePrincipal`, the 004/012/027/028/029 split);
- the `@OrgScoped` admin register scopes by the **path `:orgId`** that the guard chain already
  proved the actor belongs to (the 029 identity-verification-admin precedent), so a foreign
  `:orgId` resolves to an EMPTY register (cross-org → empty / 404).

There is no central tenant-model catalog edit for this feature; the scope is enforced at every
data-access call site by the explicit `organizationId` filter.

**PII-handling rule (Article XIII / FR-007).** The physical-location text, the emergency-contact
name/phone/relationship, and the responder `note` are PII (a telemedicine-emergency requirement)
retained on the row for the clinician, but they are structurally EXCLUDED from every audit
payload — the typed `apps/api/src/audit/crisis-events.ts` constructors carry only ids / subjectKey
/ stepType / escalationKind / severity / reason facts, and the row→DTO mappers
(`crisis.mappers.ts`) project the same PII-free subset.

---

## 1. Enums (additive)

```prisma
/// Feature 031 — the kind of crisis escalation a clinician recorded (FR-004). DUTY_TO_WARN =
/// a third-party warning obligation; SAFETY_CONCERN = a general welfare concern; SELF_HARM_RISK
/// = a self-harm/suicide risk; EMERGENCY_SERVICES_CONTACTED = emergency services were contacted.
enum CrisisEscalationKind {
  DUTY_TO_WARN
  SAFETY_CONCERN
  EMERGENCY_SERVICES_CONTACTED
  SELF_HARM_RISK
}

/// Feature 031 — the assessed severity of a crisis escalation (FR-004). PII-free triage label.
enum CrisisSeverity {
  LOW
  MEDIUM
  HIGH
  CRITICAL
}
```

The DTO wire enums (`CRISIS_ESCALATION_KINDS`, `CRISIS_SEVERITIES` in `dto/crisis.dto.ts`)
mirror these Prisma enums exactly and are the `@IsIn(...)` validators on the escalate request.

---

## 2. `RequiredStepType` — two additive values (FR-001)

The existing 011 enum is **extended** (it is NOT a new enum) so the THERAPY template can mandate
crisis safety steps that materialize as `MeetingRequiredStep` rows:

```prisma
enum RequiredStepType {
  INTAKE
  CONSENT
  IDENTITY_CHECK
  ATTENDANCE
  CERTIFICATE
  LOCATION            // feature 031 — the patient's current physical location (dispatch)
  EMERGENCY_CONTACT   // feature 031 — who to contact in a crisis
}
```

- The THERAPY template seed (`templates.seed.ts`) now lists
  `requiredSteps: ['INTAKE', 'CONSENT', 'LOCATION', 'EMERGENCY_CONTACT']`; the existing 011
  materialization creates a `MeetingRequiredStep` row PENDING for each on a THERAPY-template
  meeting. A crisis capture flips the matching row PENDING→SATISFIED with
  `satisfactionSource: 'CRISIS_SAFETY_CAPTURED'` via a guarded `updateMany`
  (`CrisisSafetyService.satisfyStep`).
- `required-steps.service.ts` `REQUIRED_STEP_TYPES` and the `required-step-gate.adapter.ts`
  step-type union were widened to include `LOCATION` / `EMERGENCY_CONTACT`; their generic
  required-step verdict treats them as satisfied-by-the-crisis-capture (the capture flips the
  row directly via its own guarded `updateMany`, not via the generic satisfier).
- `MeetingRequiredStep` itself is **not owned by 031** — it is the 011 model this feature reads
  and flips; no column was added to it.

---

## 3. `PatientSafetyContext` — the per-(meeting, subject) safety capture (FR-002; US1)

**MUTABLE** (idempotent upsert on capture — the `SubjectAgeProfile` precedent; **NO append-only
trigger**).

```prisma
model PatientSafetyContext {
  id             String  @id @default(uuid())
  organizationId String          // tenant boundary (FR-006)
  meetingId      String          // the 002 meeting this safety context gates (FR-002)
  occurrenceId   String?         // the occurrence the capture happened in (null for a single meeting)

  /// A stable resolved key mirroring the lobby/media `resolvedIdentityKey`
  /// ('acct:<id>' | 'guest:<id>') so the gate matches the subject deterministically.
  subjectKey String

  /// The patient's stated current physical location (FR-002) — free text (NOT geocoded).
  /// PII: retained as a telemedicine-emergency requirement; NEVER audited (FR-007).
  physicalLocationText String

  /// The emergency contact (FR-002). phone is PII; name + relationship PII-adjacent — never
  /// audited. Optional — a patient may capture location first and the contact in a 2nd call.
  emergencyContactName         String?
  emergencyContactPhone        String?
  emergencyContactRelationship String?

  /// Who captured — the acting account (a host/staff capture-on-behalf) or null when the
  /// patient captured it themselves through their own session token.
  capturedByAccountId String?

  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt
  correlationId String          // the capture correlation id (Article XIII); flows to the audit event

  organization Organization  @relation(fields: [organizationId], references: [id])
  meeting      Meeting       @relation(fields: [meetingId], references: [id], onDelete: Cascade)
  crisisEvents CrisisEvent[]

  @@unique([meetingId, subjectKey])     // one context per (meeting, subject) — upsert key (FR-002)
  @@index([organizationId, meetingId])  // a meeting's safety contexts (the admin register read)
  @@map("patient_safety_context")
}
```

- **Role.** Holds the location + emergency contact a patient supplies before joining. Capture is
  an **idempotent upsert** on `(meetingId, subjectKey)`: a capture supplies only its own fields,
  the other capture's fields are preserved (the upsert `update` touches only supplied columns).
  A location-only first capture sets `physicalLocationText`; an emergency-contact-first capture
  falls back to `physicalLocationText = ''` (NOT-NULL satisfied) and the LOCATION step stays
  PENDING until location is captured.
- **Tenant-scoping field:** `organizationId`.
- **Append-only?** NO — deliberately mutable (the `subject_age_profile` precedent); there is no
  `patient_safety_context` trigger in `append_only.sql`.
- **Key invariants:** exactly one row per `(meeting, subjectKey)` (the `@@unique` — proven by
  `IDEMPOTENT-CAPTURE`); a guest and an account participant each get their own row (distinct
  `subjectKey`); the `hasLocation` / `hasEmergencyContact` / `allSatisfied` flags echoed to the
  caller derive purely from the row's columns (`crisis.mappers.ts#toSafetyContextResult`), never
  the PII values themselves leaving as text in audit.

---

## 4. `CrisisEvent` — append-only duty-to-warn evidence (FR-004; US3)

**APPEND-ONLY** — DB-hardened `no_update`/`no_delete` triggers (the `consent_record` /
`privilege_interval_event` precedent).

```prisma
model CrisisEvent {
  id             String  @id @default(uuid())
  organizationId String          // tenant boundary (FR-006)
  meetingId      String          // the 002 meeting this escalation concerns (FR-004)
  occurrenceId   String?         // the occurrence the escalation happened in (null for a single meeting)

  /// The escalation subject ('acct:<id>' | 'guest:<id>'); null = whole-room escalation (FR-004).
  subjectKey String?

  /// The patient safety context snapshotted at escalation time (the location + emergency contact
  /// the responder evidence references); null when no context had been captured / whole-room.
  safetyContextId String?

  escalationKind CrisisEscalationKind   // DUTY_TO_WARN | SAFETY_CONCERN | EMERGENCY_SERVICES_CONTACTED | SELF_HARM_RISK
  severity       CrisisSeverity         // LOW | MEDIUM | HIGH | CRITICAL (PII-free triage label)

  /// The responder's free-text evidence note (FR-004). PII: retained on the immutable row as
  /// duty-to-warn evidence; NEVER copied into an audit payload (FR-007).
  note String?

  escalatedByAccountId String          // the host/staff who recorded the escalation (FR-005)

  /// The escalation double-tap guard (FR-004): a repeat POST with the same key returns the same
  /// row (no duplicate). Null = no idempotency key supplied.
  idempotencyKey String?

  createdAt     DateTime @default(now())
  correlationId String          // the escalation correlation id (Article XIII); flows to the audit event

  organization  Organization          @relation(fields: [organizationId], references: [id])
  meeting       Meeting               @relation(fields: [meetingId], references: [id], onDelete: Cascade)
  safetyContext PatientSafetyContext? @relation(fields: [safetyContextId], references: [id])

  @@unique([meetingId, idempotencyKey])                // the double-tap guard (FR-004)
  @@index([organizationId, meetingId, createdAt])      // a meeting's crisis register (the admin read)
  @@index([organizationId, createdAt])                 // the org-wide crisis register (the admin read)
  @@map("crisis_event")                                // MUST match the append-only trigger identifier
}
```

- **Role.** The tamper-evident responder evidence written on a one-tap escalation. `subjectKey`
  null = a whole-room escalation; set = patient-targeted. On a targeted escalation the service
  snapshots the captured `PatientSafetyContext.id` into `safetyContextId`.
- **Tenant-scoping field:** `organizationId`.
- **Append-only?** YES — `crisis_event_no_update` + `crisis_event_no_delete` `BEFORE` triggers
  call `audit_append_only()` (see §6). UPDATE/DELETE are rejected at the DB.
- **Idempotency:** `@@unique([meetingId, idempotencyKey])` is the double-tap guard. A second
  escalate with the same `idempotencyKey` raises `P2002`, caught in `CrisisEscalationService`,
  which re-reads and returns the existing row (no second row, **no second audit/notify**). With
  `idempotencyKey = null` Postgres treats nulls as distinct, so each keyless escalate is a new
  row.
- **Key invariants:** the row is immutable once written (`CRISIS-EVENT-APPEND-ONLY`); exactly one
  row per `(meeting, idempotencyKey)` (`IDEMPOTENT-ESCALATE`); the `note` (and all PII) survive on
  the row but never enter an audit payload (`AUDIT-PII-FREE`).

---

## 5. `Organization` + `Meeting` back-relations (additive only)

```prisma
model Organization {
  // … existing fields/relations unchanged …
  patientSafetyContexts        PatientSafetyContext[]
  crisisEvents                 CrisisEvent[]
}

model Meeting {
  // … existing fields/relations unchanged …
  patientSafetyContexts   PatientSafetyContext[] // feature 031 — per-meeting patient safety contexts (additive)
  crisisEvents            CrisisEvent[]          // feature 031 — per-meeting crisis-escalation evidence (additive)
}
```

No other existing model is touched. `MeetingRequiredStep` (011) is read/flipped but not altered.

---

## 6. Append-only triggers (`migrations-extra/append_only.sql`)

Pasted into the tail of the generated migration
(`20260620141719_031_crisis_safety/migration.sql`, Article XVI), guarded by `to_regclass` so it
is a no-op until the table exists:

```sql
DO $$
BEGIN
  IF to_regclass('public.crisis_event') IS NOT NULL THEN
    EXECUTE 'DROP TRIGGER IF EXISTS crisis_event_no_update ON crisis_event';
    EXECUTE 'CREATE TRIGGER crisis_event_no_update BEFORE UPDATE ON crisis_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
    EXECUTE 'DROP TRIGGER IF EXISTS crisis_event_no_delete ON crisis_event';
    EXECUTE 'CREATE TRIGGER crisis_event_no_delete BEFORE DELETE ON crisis_event
             FOR EACH ROW EXECUTE FUNCTION audit_append_only()';
  END IF;
END $$;
```

- The triggers reuse the shared `audit_append_only()` function (its `RAISE` names the refused op).
- `patient_safety_context` is **deliberately NOT triggered** — it is mutable (idempotent upsert).
- Append-only rule for the file itself: a shipped statement is never edited; only appended to.

---

## 7. Migration & constraints

- One additive migration `packages/database/prisma/migrations/20260620141719_031_crisis_safety/`
  adds `CrisisEscalationKind` + `CrisisSeverity`, the `LOCATION` / `EMERGENCY_CONTACT`
  `RequiredStepType` values, the `PatientSafetyContext` + `CrisisEvent` models, the
  `Organization` + `Meeting` back-relations, and (in the migration tail) the two `crisis_event`
  append-only triggers.
- After the schema change: `pnpm --filter @repo/database migrate:dev -- --name 031_crisis_safety`,
  the client regenerates (`postinstall`), then the API contract is regenerated + committed
  (`pnpm --filter @repo/api-client generate`).
