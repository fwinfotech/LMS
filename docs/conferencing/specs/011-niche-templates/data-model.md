# Data Model — Niche Workflow Templates (011)

**Feature**: 011-niche-templates · **Date**: 2026-06-12 · **Storage**: PostgreSQL
17 via Prisma 7.8 + `@prisma/adapter-pg`. **All additions are additive** — no
existing model is rewritten; only **back-relations** are added to `Organization`
and `Meeting`. The `Meeting` template fields (`templateId`,
`appliedTemplateConfig`, `requiredSteps`) **already exist** (added by 002 for this
feature) and are **populated**, not reshaped, here. Schema lives at
`packages/database/prisma/schema.prisma`.

---

## 1. New models

### 1.1 `MeetingTemplate` — the org-level, vertical-typed, validated config bundle

The unit selected on meeting creation, cloned/edited by an Admin, and resolved by
the four replaced ports. **Org-scoped** (FR-001). The whole config is **one
validated JSON column** (`config`) so 2–3 more verticals and a V2 builder add
**no migration** (FR-003/SC-014); the config is validated by the shared
`MeetingTemplateConfigSchema` (Zod) on every write (FR-002/SC-009).

```prisma
/// MeetingTemplate — an org-level, vertical-typed, named bundle of session
/// defaults + required steps (feature 011). The `config` JSON is validated on
/// write by the shared MeetingTemplateConfigSchema (Zod) — an invalid template
/// can never be stored or selected (FR-002). Resolved by the four real adapters
/// (002/005/006/008) and snapshotted onto a meeting at creation (FR-006).
model MeetingTemplate {
  id             String                @id @default(uuid()) // opaque identity (FR-004)
  organizationId String // tenant boundary (FR-001/FR-025)
  vertical       TemplateVertical // LEGAL | THERAPY | EDUCATION | FITNESS (FR-001/FR-004)
  name           String // display name (may carry org-authored text; never the identity)
  description    String? // optional admin description
  status         TemplateStatus        @default(ACTIVE) // ACTIVE | ARCHIVED (archived = unselectable, snapshots survive)

  /// The validated config bundle (FR-003): admission policy; recording default +
  /// playbackAudience + retentionDefaultDays + consentNoticeKey; layoutMode;
  /// share permissionMode + preGrants; chat announceMode + cannedMessages +
  /// compliancePrompts; filePermissionDefault; reminderOffsetsMinutes;
  /// requiredSteps[]. Shape = MeetingTemplateConfigSchema (packages/shared).
  config Json

  // Attribution (FR-025) — the acting member (feature 001).
  createdByAccountId String
  clonedFromId       String? // the source template when this was cloned (FR-023); null for seeded/originals

  createdAt DateTime @default(now())
  updatedAt DateTime @updatedAt

  organization Organization      @relation(fields: [organizationId], references: [id])
  clonedFrom   MeetingTemplate?  @relation("TemplateClone", fields: [clonedFromId], references: [id])
  clones       MeetingTemplate[] @relation("TemplateClone")

  // One ACTIVE template per (org, vertical, name) — re-seeding is idempotent (Article XII / R7).
  @@unique([organizationId, vertical, name])
  @@index([organizationId, status]) // the org catalog list (active first)
  @@index([organizationId, vertical, status]) // per-vertical resolution
}
```

**Notes**

- `config` is **not** normalized into columns — that is the deliberate no-churn
  decision (research R3). Validation is at the **service write boundary** (Zod),
  not the DB; the DB stores the validated JSON.
- `status = ARCHIVED` makes a template **unselectable** for new meetings but does
  **not** delete it and **never** touches meetings already created from it (their
  config is snapshotted — C8/FR-006). Hard delete is not offered (archival
  preserves the clone lineage + audit references).
- `clonedFromId` records clone lineage (FR-023) without coupling the clone to the
  source's later edits (the clone is an independent row).

### 1.2 `MeetingRequiredStep` — per-meeting required-step state (the gate's source of truth)

A required step has **lifecycle** (must be satisfied once, gates a dependent
action, is audited on satisfaction **and** bypass, is idempotent) — so it is a
**row**, not just an audit entry (research R4). One row per declared step on a
meeting created from a template; the **declared list** is also snapshotted on
`Meeting.requiredSteps` (002's field, immutable — C8). This row tracks
**satisfaction**.

```prisma
/// MeetingRequiredStep — the per-meeting satisfaction state of one required step
/// declared by the meeting's template (feature 011). The gate at each dependent
/// lifecycle point reads `status`: PENDING => block (409); SATISFIED => proceed.
/// Satisfaction is idempotent (FR-018). The backing engine (012 consent / 013
/// attendance / certificate / identity) is a seam with a safe default — the gate +
/// record hold regardless of whether it is bound (FR-019/SC-010).
model MeetingRequiredStep {
  id             String              @id @default(uuid())
  organizationId String // tenant boundary (FR-025)
  meetingId      String // the 002 meeting this step gates (FR-014)

  stepType RequiredStepType // INTAKE | CONSENT | IDENTITY_CHECK | ATTENDANCE | CERTIFICATE
  status   RequiredStepStatus @default(PENDING) // PENDING | SATISFIED | BLOCKED

  // Satisfaction attribution (FR-017) — who satisfied it, when, and the seam verdict.
  satisfiedByActorType AuditActorType? // ACCOUNT | GUEST | SYSTEM (when SATISFIED)
  satisfiedByAccountId String?
  satisfiedByGuestId   String?
  satisfiedAt          DateTime?
  /// PII-free snapshot of the backing-seam verdict that satisfied the step
  /// (e.g. 'ALLOWED' from the consent gate; 'RECORDED' for the safe default).
  satisfactionSource   String?

  createdAt     DateTime @default(now())
  updatedAt     DateTime @updatedAt
  correlationId String // the creation/satisfaction correlation id (Article XIII)

  organization Organization @relation(fields: [organizationId], references: [id])
  meeting      Meeting      @relation(fields: [meetingId], references: [id], onDelete: Cascade)

  // One state row per (meeting, stepType) — satisfaction is idempotent (FR-018).
  @@unique([meetingId, stepType])
  @@index([organizationId, meetingId]) // a meeting's required-step states (the gate read)
  @@index([meetingId, status]) // unsatisfied-step lookup at a gate
}
```

**Notes**

- `@@unique([meetingId, stepType])` is the **idempotency key** (FR-018): a
  duplicate satisfaction is an `upsert`/guarded `updateMany` no-op; the gate stays
  open and the audit is written **once**.
- A refused bypass does **not** change the row's `status` at MVP/V1 — the step
  **remains PENDING** for legitimate satisfaction (a bypass does not permanently
  lock a step); the refusal is captured **only** as the `template.required_step_blocked`
  **audit event** (the evidence record), never as a row write. The `BLOCKED` enum
  value is therefore **reserved** (defined for forward-compatibility with a future
  explicit-lock/override posture) and is **not written by any current flow** — the
  satisfy path only ever transitions `PENDING → SATISFIED` (T030). The blocked
  **event** is always audited.
- The backing seam supplies `satisfactionSource`: today the consent step records
  the `ConsentGatePort` ALLOWED-after-notice verdict; attendance/certificate/
  identity record `'RECORDED'` (safe default). When 012/013 bind, the **real**
  verdict fills this field — **no reshape** (FR-019).

---

## 2. New enums

```prisma
/// Feature 011 — the four shipped/designed-for verticals (FR-001/FR-004).
enum TemplateVertical {
  LEGAL
  THERAPY
  EDUCATION
  FITNESS
}

/// Feature 011 — template lifecycle. ARCHIVED = unselectable; snapshots survive.
enum TemplateStatus {
  ACTIVE
  ARCHIVED
}

/// Feature 011 — the recognized required-step types (FR-014). An unrecognized
/// type in a config is rejected on write (FR-002).
enum RequiredStepType {
  INTAKE
  CONSENT
  IDENTITY_CHECK
  ATTENDANCE
  CERTIFICATE
}

/// Feature 011 — per-meeting required-step satisfaction state (FR-015/FR-016).
enum RequiredStepStatus {
  PENDING
  SATISFIED
  BLOCKED
}
```

> `AuditActorType` (used by `MeetingRequiredStep`) is the **existing** enum from
> feature 001 — reused, not redefined.

---

## 3. Back-relations on existing models (additive only)

```prisma
model Organization {
  // … existing fields/relations unchanged …
  meetingTemplates     MeetingTemplate[]     // feature 011 (additive back-relation)
  meetingRequiredSteps MeetingRequiredStep[] // feature 011 (additive back-relation)
}

model Meeting {
  // … existing fields unchanged, INCLUDING the 002-added template fields:
  //   templateId            String?
  //   appliedTemplateConfig Json?     // ← now POPULATED with the full snapshot (R2)
  //   requiredSteps         String[]  // ← now POPULATED with the declared step list
  requiredStepStates MeetingRequiredStep[] // feature 011 (additive back-relation)
}
```

**No field of `Meeting` is added or changed.** `appliedTemplateConfig` already
exists as `Json?`; this feature simply writes the **full** resolved config into it
(the resolver returns a structural superset of `ResolvedTemplateConfig` — research
R2). `requiredSteps` (the `String[]`) is the **immutable declared list**;
`MeetingRequiredStep` rows track **satisfaction**.

---

## 4. The validated config shape (`MeetingTemplateConfigSchema`, `packages/shared`)

A **Zod** schema (the single source the resolver, the adapters, the API DTOs, and
the admin RHF form all share). It is the **value object** inside
`MeetingTemplate.config` and the **superset** the resolver returns. Validation
(FR-002) rejects unknown enums, an unrecognized required-step type, an
out-of-range reminder offset, and contradictory postures.

```text
MeetingTemplateConfig = {
  // — feature 002 / 003 / 004 base (the ResolvedTemplateConfig 5 fields) —
  admissionPolicy:        'WAITING_ROOM' | 'OPEN' | 'LOCKED'        // matches 003 (FR-003)
  recordingDefault:       boolean                                   // 002/008 base flag
  layoutMode:             'DEFAULT' | 'SPEAKER' | 'GRID' | …        // matches 004 modes
  reminderOffsetsMinutes: number[] | null   // each 0..N, sorted, deduped; null = org/env default
  requiredSteps:          RequiredStepType[]                        // deduped; recognized types only

  // — feature 005 share slice (read by TemplateSharePolicyPort) —
  share: {
    permissionMode: ScreenSharePermissionMode                      // matches 005 enum
    preGrants?:     string[]                                        // resolved identity keys (optional)
  }

  // — feature 006 chat slice (read by TemplateChatPolicyPort) —
  chat: {
    announceMode:      ChatAnnounceMode                             // matches 006 enum
    cannedMessages:    { id, labelKey, bodyKey, scope: 'ROOM'|'ANNOUNCEMENT' }[]   // i18n KEYS (FR-022)
    compliancePrompts: { id, labelKey, bodyKey, scope: 'ROOM'|'ANNOUNCEMENT' }[]   // i18n KEYS (FR-022)
  }

  // — feature 008 recording slice (read by RecordingTemplatePolicyPort) —
  recording: {
    recordByDefault:     boolean
    playbackAudience:    string[]            // roles (e.g. ['HOST','ADMIN'])
    retentionDefaultDays: number | null      // null ⇒ 014/008 per-vertical default
    consentNoticeKey:    string              // niche-aware i18n key (FR-012/FR-020)
  }

  // — feature 010 file default (config-only; no 010 seam to repoint — research R8) —
  filePermissionDefault: 'PRIVATE' | 'HOST_AND_ADMIN'              // honored by 010's default-deny model
}
```

**Cross-field (contradictory-posture) validation** (FR-002): e.g. if
`recording.recordByDefault === true` but `requiredSteps` omits `CONSENT` **and**
the vertical mandates consent-before-recording → reject; if `admissionPolicy ===
'OPEN'` but the vertical mandates a waiting room → reject; if a `preGrant`/audience
references an unknown role → reject; if a canned/compliance entry carries a raw
literal instead of an i18n key → reject. The exact rule set is encoded in the Zod
`.superRefine`.

**Note on field carriage (research R2)**: the **frozen** `ResolvedTemplateConfig`
interface (002) is the **first 5 fields** above. The real resolver returns the
**whole** object (all slices); 002 spreads it into `appliedTemplateConfig` verbatim
(`appliedTemplateConfig: resolved as unknown as Prisma.InputJsonValue`), so the
share/chat/recording/file slices land in the **snapshot** without the interface or
002's code changing. The three meeting-keyed adapters read the snapshot and project
their slice (validated with the same Zod schema at the boundary).

---

## 5. Audit event catalog (added to `packages/shared/src/audit.ts`)

A new `TEMPLATE_ACTIONS` `as const` array + a `TemplateAction` union member added
to `AuditEventInput['action']`, and added to the API recorder's `KNOWN_ACTIONS`
allowlist (`apps/api/src/audit/audit-recorder.service.ts`). Emitted through the
**unchanged** `AuditPort`/`AuditRecorder` (the live 009 hash-chained store). Typed
constructors live in `apps/api/src/audit/template-events.ts` (facts/ids/labels
only — never config bodies; the `recording-events.ts`/`file-events.ts` pattern).

| Action | Target | When | Payload (facts only) |
|---|---|---|---|
| `template.created` | `MeetingTemplate` | a template is created/seeded | `{ vertical, name }` |
| `template.cloned` | `MeetingTemplate` | an Admin clones a template (FR-023) | `{ clonedFromId, vertical, name }` |
| `template.updated` | `MeetingTemplate` | an Admin edits a template (FR-023) | `{ changedFields[] }` (no bodies) |
| `template.archived` | `MeetingTemplate` | a template is archived | `{ }` |
| `template.selected` | `Meeting` | a meeting is created from a template (FR-008) | `{ templateId, vertical, requiredSteps[] }` |
| `template.required_step_satisfied` | `Meeting` | a required step flips → SATISFIED (FR-017) | `{ stepType, satisfactionSource }` |
| `template.required_step_blocked` | `Meeting` | a bypass/gated action is refused (FR-016/FR-017) | `{ stepType, attemptedAction, reason }` |

**Notes**

- `template.selected` is the audit record of US1-AS4 ("who created which meeting
  from which template"). It is **in addition to** 002's existing `meeting.created`
  (which is unchanged).
- A **non-Admin** clone/edit attempt is refused by the RBAC guard's standard
  `access.denied` event (already in `IDENTITY_ACCESS_ACTIONS`, the 001/002
  convention) — there is **no** `template.clone_denied` action.
- A required-step **satisfaction is idempotent** at the row (§1.2); the audit event
  is written **once** (on the PENDING→SATISFIED transition only).

---

## 6. Tenant scoping (`packages/database/src/tenant.ts`)

Add to `TENANT_OWNED_MODELS`:

```text
'MeetingTemplate',
'MeetingRequiredStep',
```

so the admin catalog / clone / edit / read surfaces (`@OrgScoped` +
`TenantPrismaService`) are **auto-scoped** by org at the data-access layer (Article
VII). The resolver + the three meeting-keyed adapters scope by the meeting row's
own `organizationId` (the participant/host token context, raw client). A
`templateId` belonging to another org resolves as **not selectable** (the plain
default / `404` — FR-007/R6), never applying a foreign template.

---

## 7. State machines

### 7.1 Template lifecycle

```
            create / clone / seed
   (absent) ─────────────────────────▶  ACTIVE  ──── edit (validated) ──▶ ACTIVE
                                          │
                                          │ archive
                                          ▼
                                       ARCHIVED   (unselectable; snapshots & clones survive)
```

- An **edit** re-validates the config (FR-002) and is **non-retroactive** — it
  never touches meetings already created (C8/FR-024).
- **ARCHIVED** is terminal-for-selection; the row + its audit references persist.

### 7.2 Required-step satisfaction (per meeting)

```
   ┌── gated action attempted while PENDING ──▶ refuse 409 + audit (template.required_step_blocked); stays PENDING
   │                                            (a forced-skip/bypass → 403 + audit; also stays PENDING)
   │
   PENDING ──── satisfy (seam verdict ALLOWED/RECORDED) ───▶  SATISFIED ──(idempotent re-satisfy: no-op)──▶ SATISFIED
                                                                  │
                                                                  └── gated action attempted ──▶ proceed
```

> The row only ever holds `PENDING` or `SATISFIED` at MVP/V1. A refused gated action
> or bypass leaves the row **PENDING** and is recorded **only** as the
> `template.required_step_blocked` audit event; the `BLOCKED` enum value is
> **reserved** and not written by the current flow (§1.2).

- **PENDING → block** the dependent action (`409 REQUIRED_STEP_NOT_SATISFIED`).
- **satisfy** = the backing seam returns ALLOWED (consent) / the step is recorded
  (attendance/cert/identity safe default) → SATISFIED + `template.required_step_satisfied`.
- **bypass attempt** = `403 REQUIRED_STEP_BYPASS_DENIED` + `template.required_step_blocked`
  (no silent skip — C3/FR-016).
- **idempotent**: a re-satisfy of a SATISFIED step is a no-op; the gate stays open;
  no second audit (FR-018).

---

## 8. Migration & integrity

- **One additive migration** (`pnpm --filter @repo/database migrate:dev -- --name
  niche_templates`). It creates `MeetingTemplate`, `MeetingRequiredStep`, the four
  enums, and the back-relations.
- **Ordering constraint** (Article XVI): `MeetingTemplate`/`MeetingRequiredStep`
  have FKs to `Organization` (001) and `Meeting` (002) and use `AuditActorType`
  (001). The migration's timestamp prefix MUST sort **after** the latest existing
  migration `20260612040000_files` — file it `20260612050000_niche_templates` (or
  later). Verify with a fresh-DB `migrate deploy` of all migrations.
- **Append-only enforcement**: not required for these tables. The **audit** events
  (§5) are hash-chained + DB-append-only by **009** (this feature only emits).
  `MeetingTemplate` rows are **mutable by design** (clone/edit, FR-023);
  `MeetingRequiredStep` evolves PENDING→SATISFIED by design — neither is an
  append-only ledger. The **immutable historical fact** is the
  `Meeting.appliedTemplateConfig`/`requiredSteps` **snapshot** (002's field), whose
  immutability is a service invariant (never re-written after creation — C8) and is
  asserted by the snapshot-immutability test (SC-002).
- `packages/database/src/index.ts` re-exports the new models + enums; the API and
  frontends consume them via `@repo/database` / the generated client.
