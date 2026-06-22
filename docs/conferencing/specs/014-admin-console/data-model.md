# Phase 1 Data Model — Admin Console (014)

**Feature**: 014-admin-console | **Date**: 2026-06-13 | **Spec**: [spec.md](./spec.md)
| **Research**: [research.md](./research.md)

**Additive only.** This feature adds **three new models** and **four new enums**
plus `Organization` back-relations. **No existing model is altered** — the
`legalHold` Boolean columns 014's legal-hold administration flips already exist on
`ChatMessage` (schema ~L1156), `Recording` (~L1535), and `File` (~L1741), and the
five retention ports 014 fills keep their **frozen interfaces** (014 swaps the
*binding* to org-backed adapters, not the schema). All new models are
**org-scoped** (an `organizationId` FK + a `@@unique`/`@@index` leading with it),
participating in the `TenantPrismaService` tenant boundary (Article VII).

Schema file: `packages/database/prisma/schema.prisma`. Migration:
`pnpm --filter @repo/database migrate:dev -- --name admin_console`.

---

## 1. New enums

```prisma
/// The five data classes with an organization-configurable retention value (FR-007, Article IX).
enum RetentionDataClass {
  CHAT
  RECORDING
  FILE
  ATTENDANCE
  AUDIT_LOG
}

/// How a retention value is expressed (FR-009). DAYS = a bounded window; RETAIN = keep
/// indefinitely (the audit-log default — evidence of last resort).
enum RetentionMode {
  DAYS
  RETAIN
}

/// What a legal hold is scoped to (FR-012, research R4b). SESSION covers a meeting/session's
/// chat + recordings + attendance; FILE covers a single file (files are not session-bound).
enum LegalHoldScopeType {
  SESSION
  FILE
}

/// A legal hold's lifecycle (FR-014). ACTIVE suppresses deletion; LIFTED resumes retention.
enum LegalHoldStatus {
  ACTIVE
  LIFTED
}
```

---

## 2. `OrgMeetingDefaults` — the bottom of the precedence chain (FR-001…FR-006; US1)

The organization's default meeting settings that a new meeting **inherits** when
no template default (011) or per-meeting override (002) sets a higher-precedence
value. **One row per organization** (1:1). Owned here; read by feature 011's
`MeetingTemplateResolver` via the `OrgDefaultsPort` seam. Vertical-aware in
**presentation** only — the stored model is shared across verticals.

```prisma
model OrgMeetingDefaults {
  id                    String   @id @default(uuid())
  organizationId        String   @unique // 1:1 with Organization; tenant boundary (FR-001)

  // The supported meeting defaults (mirror Meeting's columns + the template config slices).
  admissionPolicy       String   @default("WAITING_ROOM") // safe baseline (Article I); "WAITING_ROOM" | "OPEN"
  recordingDefault      Boolean  @default(false)          // safe baseline: recording OFF (Article I)
  layoutMode            String   @default("DEFAULT")
  chatEnabled           Boolean  @default(true)
  screenSharePolicy     String   @default("HOST_ONLY")    // "HOST_ONLY" | "EVERYONE" (safe baseline: host-only)
  reminderOffsetsMinutes Int[]   @default([])             // empty = use org/env reminder default (002)

  updatedByAccountId    String   // the Admin who last changed it (audit/explainability)
  createdAt             DateTime @default(now())
  updatedAt             DateTime @updatedAt

  organization          Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)

  @@index([organizationId])
}
```

- **Validation** (DTO, Article XVII): `admissionPolicy` ∈ {`WAITING_ROOM`,`OPEN`};
  `screenSharePolicy` ∈ {`HOST_ONLY`,`EVERYONE`}; `layoutMode` a known mode;
  `reminderOffsetsMinutes` positive ints. Defaults favor **safe** values; setting
  a less-safe value (e.g. `OPEN`) is allowed but **audited** as deliberate (FR-004).
- **Precedence / non-retroactivity** (FR-003/FR-006): the resolver reads this row
  as the base, a template refines it, a per-meeting DTO overrides both, and the
  **resolved** values are snapshotted into the existing `Meeting.appliedTemplateConfig`
  at creation — so changing this row never mutates already-created meetings.
- **Default-when-absent**: the `OrgDefaultsPort` adapter returns the **env-backed
  baseline** (the current `PLAIN_ORG_DEFAULTS` + env chat/reminder defaults) when
  no row exists, so behavior is unchanged until an Admin saves.

---

## 3. `RetentionPolicy` — the org-configurable value per data class (FR-007…FR-011; US4)

The organization's retention value for each data class. **One row per
(organizationId, dataClass).** Owned here; **read by** each data-class feature's
deletion sweep through its **existing, unchanged** retention port (014's adapter
resolves the row). The **value, not the enforcement** — sweeps stay owned by
006/008/010/013 (Article X).

```prisma
model RetentionPolicy {
  id                 String             @id @default(uuid())
  organizationId     String             // tenant boundary (FR-007)
  dataClass          RetentionDataClass // CHAT | RECORDING | FILE | ATTENDANCE | AUDIT_LOG

  mode               RetentionMode      @default(DAYS) // DAYS for chat/recording/file/attendance; RETAIN default for audit log
  retentionDays      Int?               // the window in days when mode = DAYS; null when RETAIN

  updatedByAccountId String
  createdAt          DateTime           @default(now())
  updatedAt          DateTime           @updatedAt

  organization       Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)

  @@unique([organizationId, dataClass]) // one policy per class per org (deterministic; last-write-wins, FR-031)
  @@index([organizationId])
}
```

- **Bounds validation** (FR-010, Article XVII): `retentionDays` is validated
  against per-class platform bounds (new env vars, e.g. `CHAT_RETENTION_MIN_DAYS`
  /`CHAT_RETENTION_MAX_DAYS`, …); an out-of-bounds value is **rejected** with
  `400 RETENTION_OUT_OF_BOUNDS` and **nothing is saved** (the prior valid value
  stands). `AUDIT_LOG` may be set to `RETAIN` (default) or a `DAYS` horizon within
  bounds.
- **Defaults** (FR-009): when no row exists, the adapter returns the **shortest
  defensible** env default per class (`chatRetentionDefaultDays`,
  `recordingRetentionDefaultDays` + per-vertical, `fileRetentionDefaultDays`,
  attendance never-due, audit `RETAIN`). The console pre-fills these as the safe
  baseline.
- **Seam consumption** (FR-008, SC-004): the 014 adapters compute the same
  `{ retainUntil, legalHold }` (or `{ retain, legalHold }` for audit) the existing
  default adapters return, but using the org row's days — so each feature's
  `retentionDueAt` snapshot reflects the org value with **no interface change**.
- **Enforcement boundary** (FR-011): shortening a value does **not** delete in-band
  — it changes what the owning feature's next idempotent sweep enforces.

---

## 4. `LegalHold` — the hold state + administration (FR-012…FR-015; US5)

The state that **suppresses retention deletion** for held data, with place/lift
administration (actor, time, reason). Owned here; **honored** by each data-class
sweep (chat/recording/file via the per-row `legalHold` column 014 flips;
attendance via its never-due default; audit log append-only). Hold **wins over
retention while active**.

```prisma
model LegalHold {
  id                 String             @id @default(uuid())
  organizationId     String             // tenant boundary (FR-012)
  dataClass          RetentionDataClass // the class this hold applies to (CHAT|RECORDING|FILE|ATTENDANCE|AUDIT_LOG)
  scopeType          LegalHoldScopeType // SESSION (meeting/session) | FILE
  scopeId            String             // the meetingId/mediaSessionId (SESSION) or fileId (FILE)

  status             LegalHoldStatus    @default(ACTIVE)
  reason             String?            // PII-light free text (why preserved) — audited, never blocks
  placedByAccountId  String
  placedAt           DateTime           @default(now())
  liftedByAccountId  String?            // null while ACTIVE
  liftedAt           DateTime?
  correlationId      String             // the place/lift correlation id (Article XIII)
  createdAt          DateTime           @default(now())
  updatedAt          DateTime           @updatedAt

  organization       Organization @relation(fields: [organizationId], references: [id], onDelete: Cascade)

  // One ACTIVE hold per (org, class, scope) — re-placing is idempotent; a lifted hold can be re-placed (new row).
  @@unique([organizationId, dataClass, scopeType, scopeId, status])
  @@index([organizationId, dataClass, status])
  @@index([organizationId, scopeType, scopeId])
}
```

- **Place** (FR-012/FR-013): create an `ACTIVE` row; for `CHAT`/`RECORDING`/`FILE`
  also flip the in-scope rows' existing `legalHold` column to `true` (the sweeper
  reads that column). Audited (`admin.legal_hold.placed`). Idempotent: re-placing
  an already-ACTIVE hold is a no-op (the `@@unique` on `status=ACTIVE`).
- **Lift** (FR-014): set `status=LIFTED` + `liftedAt`/`liftedByAccountId`; for
  chat/recording/file flip `legalHold` back to `false` **only if no other ACTIVE
  hold covers the row**; the data becomes deletable on the next sweep if retention
  has elapsed. Audited (`admin.legal_hold.lifted`).
- **Precedence** (FR-014): while ACTIVE, the sweep skips the held data even past
  retention (the existing sweepers already exclude `legalHold=true`); retention
  resumes only after lift.
- **Audit log** (FR-015): an `AUDIT_LOG`-class hold reinforces the append-only +
  "retain" default (no audit-deletion automation exists), keeping the trail
  hold-aware.
- **Tenant isolation**: `scopeId` is resolved through the tenant client so a hold
  can only target the acting org's sessions/files (a foreign id → not found).

---

## 5. Server-computed read views (NOT stored)

These are **composed read models** (Key Entities: "composed read view, not stored
config") — no table. Computed server-side from existing signals on each request.

- **OrganizationHealthScore** — `{ score: 0–100, band: GOOD|FAIR|AT_RISK,
  contributors: [...] }`. Pure `computeHealthScore()` over the checklist pass-ratio
  + a recent-operational-health signal (from the `ServiceHealthReader` composition).
  Server-side only (FR-021); default-deny on unknown signals.
- **ComplianceReadinessChecklist** — `{ items: [{ id, status: PASS|ATTENTION,
  explanationKey, remediationSection }], summary: { pass, attention } }`. Composes:
  `RetentionPolicy` rows (retention.configured), 012 `ConsentPolicy`/`Version`
  (consent.policy.current), 001 `Account.mfaState` × Owner/Admin memberships
  (mfa.privileged.enforced), **009 `AuditChainService` verification result**
  (audit.trail.intact), `OrgMeetingDefaults.admissionPolicy`
  (waitingroom.default.safe), and the presence of legal-hold administration
  (legalhold.available). Default-deny on "compliant" (FR-023): an unavailable/
  unconfirmed signal → ATTENTION.
- **OrgDashboard** — `{ counts: { members, upcomingMeetings, activeMeetings,
  recordings, openComplianceItems }, recentActivity: [auditEvent…], health,
  checklistSummary }`. Composes the **009 audit explorer** (bounded recent slice,
  redaction-aware) + per-class counts via the tenant client; reads only (FR-020).
- **SupportDiagnostics** — `{ operationalHealth: {...}, sessionTimeline:
  [redactedEvent…] }`. `operationalHealth` from the `ServiceHealthReader`
  composition of existing operational signals; `sessionTimeline` composes the
  **009 timeline** rendered
  through the **SUPPORT redaction profile** (content stripped at serialization,
  default-deny). Read-only, org-scoped (FR-016/FR-017).

---

## 6. `Organization` back-relations (additive)

Add to the `Organization` model (the additive-relation pattern used by every
feature):

```prisma
  // Feature 014 back-relations (additive) — admin console org-administration.
  orgMeetingDefaults OrgMeetingDefaults?  // 1:1 org defaults (bottom of precedence)
  retentionPolicies  RetentionPolicy[]    // per-data-class retention values
  legalHolds         LegalHold[]          // legal-hold administration state
```

No other model gains a relation (legal holds reference sessions/files by id
through the tenant client, not by FK, to avoid coupling 014 to every feature's
table — the same denormalized-reference pattern `LobbyArrival.meetingId` uses).

---

## 7. State & lifecycle summary

| Entity | States / lifecycle | Transitions (all audited via 009) |
|---|---|---|
| `OrgMeetingDefaults` | single mutable row | create-on-first-save; update (last validated write wins, FR-031) → `admin.org_defaults.updated` |
| `RetentionPolicy` | one row per class | upsert per class; bounds-validated → `admin.retention.updated` |
| `LegalHold` | `ACTIVE` → `LIFTED` | place (→ACTIVE, flip columns) `admin.legal_hold.placed`; lift (→LIFTED, unflip if no other hold) `admin.legal_hold.lifted` |

All three are **org-scoped**, **default-deny** (config requires the mutating
permission; Auditor read-only), and every mutation is written to the **009
hash-chained audit log** in the same transaction (no unaudited path, FR-028).
