# Data Model: Learning Paths & Programs

**Feature ID:** `051-learning-paths-programs`

This slice adds the higher-order curriculum on top of existing primitives. It introduces the `Program`
aggregate (ordered member courses + cross-course prerequisites + a competency map), `ProgramEnrollment`,
and a spanning `ProgramCredential` (mirroring 020's `Certificate`). It **reads** 011 courses (for member
validation), 015 enrollments (for the per-course access a program grants), and 034's `CourseCompletion`
latch (the single source of "course done"); it stores none of those facts itself.

## Entities

### Program (aggregate root)
An authored, named higher-order curriculum belonging to exactly one organization.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope (Art. IV) |
| `ownerId` | UUID | the authoring account (program author); basis for resource-scoped authz |
| `title` | string | required; part of the publish required-content rule |
| `description` | string | optional descriptive text |
| `lifecycleState` | enum | `draft \| published` |
| `publishedAt` | timestamp (UTC)? | set on first publish; null while draft |
| `createdAt` / `updatedAt` | timestamp (UTC) | standard |
| `deletedAt` | timestamp (UTC)? | soft-delete default (Art. IX) |

### ProgramMember
The inclusion of one existing published course in a program at a position in the program's order.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope (Art. IV) |
| `programId` | UUID | owning program |
| `courseId` | UUID | the member course (must be published + same-tenant at add time) |
| `position` | int | gap-free, duplicate-free order within the program |
| `required` | boolean | default `true`; optional members never gate completion (FR-017) |

### ProgramPrerequisite
A cross-course prerequisite edge: the `courseId` member requires the `requiresCourseId` member be
completed before it unlocks.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope (Art. IV) |
| `programId` | UUID | owning program |
| `courseId` | UUID | the gated member |
| `requiresCourseId` | UUID | the prerequisite member (must be a member; edge set must be acyclic) |

### ProgramCompetency + ProgramCompetencyCourse
A named capability the program confers, mapped to the member course(s) that teach it.

| Field (ProgramCompetency) | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope |
| `programId` | UUID | owning program |
| `name` | string | competency / skill name |

| Field (ProgramCompetencyCourse) | Type | Notes |
|---|---|---|
| `competencyId` | UUID | the competency |
| `courseId` | UUID | a member course that confers it (composite PK with `competencyId`) |
| `tenantId` | UUID | organization scope |

### ProgramEnrollment
A learner's active membership in a program; basis for program progress and the per-course access the
program implies. At most one active per `(tenant, program, learner)`.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope (Art. IV) |
| `programId` | UUID | the program |
| `learnerId` | UUID | the enrolled learner |
| `status` | enum | `active \| withdrawn` (active is the default) |
| `enrolledAt` | timestamp (UTC) | immutable first-enroll moment |

### ProgramCredential
The single spanning credential issued once a learner completes the whole required set. Mirrors 020's
`Certificate`; permanent (latch, FR-018). At most one active per `(tenant, program, learner)`.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | issuing organization (Art. IV) |
| `programId` | UUID | the completed program |
| `learnerId` | UUID | the recipient |
| `serial` | string | public, non-enumerable verification code (24 hex = 12 random bytes) |
| `issuedAt` | timestamp (UTC) | immutable; rendered region-correct downstream |

No `revokedAt` / no soft-delete on the credential — an issued program credential is permanent (FR-018);
unlike 020's per-course certificate it is never revoked or re-evaluated.

## Value objects

- **ProgramPercentage** — pure helper `programPercentage(doneRequired, totalRequired)`:
  `totalRequired <= 0 ? 0 : min(100, round(doneRequired / totalRequired * 100))`. Always within
  `[0, 100]`; never exceeds 100 even immediately after a required course is removed (FR-010/018).
- **GateDecision** — `isUnlocked(memberPrereqs: string[], completedCourseIds: Set<string>): boolean =
  memberPrereqs.every((p) => completedCourseIds.has(p))`. A member with no prerequisites is unlocked
  immediately (FR-008).
- **AcyclicCheck** — `assertNoCycle(edges: {courseId, requiresCourseId}[])` runs a DFS over the
  member→member edges and throws `PrerequisiteCycleError` (409) on a back-edge; also rejects an edge
  whose endpoints are not both members (`NonMemberPrerequisiteError`, 422) (FR-004, SC-008).
- **CompletionDecision** — `isProgramComplete(requiredCourseIds: string[], completedCourseIds:
  Set<string>): boolean = requiredCourseIds.every((c) => completedCourseIds.has(c))` (FR-017).

## Read models

- **ProgramProgress** — computed on read, not persisted:
  `{ percentage: number, completedRequired: number, totalRequired: number, nextCourseId: string | null,
  earnedCompetencyIds: string[] }`, where `completedRequired` is the count of required members in the
  learner's 034 latch set, `totalRequired` is the count of required members, `percentage` is
  `ProgramPercentage`, `nextCourseId` is the lowest-`position` unlocked-but-incomplete member, and
  `earnedCompetencyIds` are the competencies whose mapped courses the learner has completed (FR-010/011).
- **UnlockedMembers** — the set of member courses currently unlocked for the learner (no unmet
  prerequisites), used by the lazy-grant flow (D3) and to compute `nextCourseId`.

## Invariants

- **INV-1 (Art. II GATE) — no program credential before program completion:** issuance throws
  `ProgramNotCompletedError` (403) unless every **required** member is in the learner's 034 latch set
  (`isProgramComplete`). Covered by `test:invariants:gate` (SC-006).
- **INV-2 (Art. II) — single active program credential per (tenant, program, learner):** enforced by
  `@@unique(tenant_id, program_id, learner_id)` plus read-before-create and catch-and-return-winner on
  the constraint violation (race-safe). Re-evaluating issuance returns the same credential (SC-006).
- **INV-3 (Art. II GATE) — gated course never unlocked early:** a member with unmet prerequisites is
  never granted per-course access; `enroll`/recompute only grant members for which `isUnlocked` is true,
  always via `EnrollmentsService.enroll` (FR-007, SC-002).
- **INV-4 (Art. II) — acyclic, member-only prerequisites:** a prerequisite set with a cycle or a
  non-member endpoint cannot be saved (`assertNoCycle` / membership check) (FR-004, SC-008).
- **INV-5 (Art. II) — single active program enrollment per (tenant, program, learner):** enforced by
  `@@unique(tenant_id, program_id, learner_id)` + idempotent enroll (SC-005).
- **INV-6 — credential latches (permanent):** once issued, a `ProgramCredential` is never invalidated,
  revoked, or re-evaluated by later member-set or member-publication changes; `evaluateCompletion` is a
  no-op once a credential exists for the learner (FR-018).
- **INV-7 — in-flight progress tracks the current required set:** for learners without a credential,
  `ProgramProgress` is computed against the **current** required member set and never exceeds 100
  (FR-010/018).
- **INV-8 — published members only:** a course is accepted as a member only if it exists, is published,
  and is same-tenant (FR-002); a draft program is gap-free and duplicate-free in `position` (FR-001).
- **Tenant isolation (Art. IV):** every program/member/prereq/competency/enrollment/credential query
  except the public credential `findBySerial` carries `tenantId` (SC-007).

## Domain events (via transactional outbox — Art. VII/XIV)

- **`ProgramPublished`** — appended (`appendToOutbox`) in the same `$transaction` as the publish
  transition. Envelope: `aggregateType: 'Program'`, `aggregateId: <programId>`, `tenantId`, payload
  `{ programId }`, `occurredAt`. Single owner; consumed downstream by catalog/search and notifications
  (FR-016, SC-001).
- **`ProgramCompleted`** — appended in the same `$transaction` as the program-credential insert, on
  first issue only. Envelope: `aggregateType: 'ProgramCredential'`, `aggregateId: <credentialId>`,
  `tenantId`, payload `{ programId, learnerId, credentialId, completedAt }` (no PII). Single owner;
  consumed by notifications/gamification (FR-016).

### Consumed (not produced)
- **`CourseCompleted`** (034) — a single program-recompute consumer in `apps/worker` subscribes: for each
  program whose member set contains the completed course, recompute the learner's standing, grant
  newly-unlocked members via 015, and run `evaluateCompletion`. Effectively-once via `runOnce` (Art. VII).

## Prisma models (`packages/database/prisma/schema.prisma`)

```prisma
/// 051 — higher-order curriculum composing existing courses into an ordered, gated program.
model Program {
  id             String    @id @default(uuid(7)) @db.Uuid
  tenantId       String    @map("tenant_id") @db.Uuid
  ownerId        String    @map("owner_id") @db.Uuid
  title          String
  description    String    @default("")
  lifecycleState String    @default("draft") @map("lifecycle_state") // draft | published
  publishedAt    DateTime? @map("published_at")
  createdAt      DateTime  @default(now()) @map("created_at")
  updatedAt      DateTime  @updatedAt @map("updated_at")
  deletedAt      DateTime? @map("deleted_at")

  @@index([tenantId, lifecycleState])
  @@map("program")
}

model ProgramMember {
  id        String  @id @default(uuid(7)) @db.Uuid
  tenantId  String  @map("tenant_id") @db.Uuid
  programId String  @map("program_id") @db.Uuid
  courseId  String  @map("course_id") @db.Uuid
  position  Int
  required  Boolean @default(true)

  @@unique([tenantId, programId, courseId])
  @@unique([tenantId, programId, position])
  @@index([tenantId, courseId]) // powers the CourseCompleted → affected-programs fan-out
  @@map("program_member")
}

model ProgramPrerequisite {
  id               String @id @default(uuid(7)) @db.Uuid
  tenantId         String @map("tenant_id") @db.Uuid
  programId        String @map("program_id") @db.Uuid
  courseId         String @map("course_id") @db.Uuid
  requiresCourseId String @map("requires_course_id") @db.Uuid

  @@unique([tenantId, programId, courseId, requiresCourseId])
  @@index([tenantId, programId])
  @@map("program_prerequisite")
}

model ProgramCompetency {
  id        String @id @default(uuid(7)) @db.Uuid
  tenantId  String @map("tenant_id") @db.Uuid
  programId String @map("program_id") @db.Uuid
  name      String

  @@index([tenantId, programId])
  @@map("program_competency")
}

model ProgramCompetencyCourse {
  competencyId String @map("competency_id") @db.Uuid
  courseId     String @map("course_id") @db.Uuid
  tenantId     String @map("tenant_id") @db.Uuid

  @@id([competencyId, courseId])
  @@index([tenantId, courseId])
  @@map("program_competency_course")
}

model ProgramEnrollment {
  id         String   @id @default(uuid(7)) @db.Uuid
  tenantId   String   @map("tenant_id") @db.Uuid
  programId  String   @map("program_id") @db.Uuid
  learnerId  String   @map("learner_id") @db.Uuid
  status     String   @default("active") // active | withdrawn
  enrolledAt DateTime @default(now()) @map("enrolled_at")

  @@unique([tenantId, programId, learnerId])
  @@index([tenantId, learnerId])
  @@map("program_enrollment")
}

/// The spanning program-completion credential (mirrors 020 Certificate). Permanent (FR-018): never
/// revoked or re-evaluated by later member-set changes. Establishing this row emits one ProgramCompleted.
model ProgramCredential {
  id        String   @id @default(uuid(7)) @db.Uuid
  tenantId  String   @map("tenant_id") @db.Uuid
  programId String   @map("program_id") @db.Uuid
  learnerId String   @map("learner_id") @db.Uuid
  serial    String   @unique // public, non-enumerable verification code
  issuedAt  DateTime @default(now()) @map("issued_at")

  @@unique([tenantId, programId, learnerId])
  @@index([tenantId, learnerId])
  @@map("program_credential")
}
```

## Indexes

- `program (@@index tenant_id, lifecycle_state)` — backs the tenant-scoped author program list / publish
  filter.
- `program_member @@unique(tenant_id, program_id, course_id)` — duplicate-free membership;
  `@@unique(tenant_id, program_id, position)` — gap-free ordering; `@@index(tenant_id, course_id)` — the
  hot fan-out from `CourseCompleted` to the programs affected by a completed course.
- `program_prerequisite @@unique(tenant_id, program_id, course_id, requires_course_id)` — duplicate-free
  edges; `@@index(tenant_id, program_id)` — load the edge set for gating + cycle checks.
- `program_enrollment @@unique(tenant_id, program_id, learner_id)` — single active enrollment + idempotent
  enroll; `@@index(tenant_id, learner_id)` — the learner's program list.
- `program_credential serial @unique` — hot public verification lookup + serial uniqueness;
  `@@unique(tenant_id, program_id, learner_id)` — single active credential + `findByLearnerProgram`;
  `@@index(tenant_id, learner_id)` — the learner's program-credential list (issued-desc).

## Audit (Art. II/IX)

Publish writes `program.published` and credential issuance writes `program-credential.issued` to the
append-only, hash-chained audit trail (025), with `{ actorId, resource, resourceId, occurredAt }` and
metadata `{ programId }` / `{ programId, learnerId }` (no serial, no PII).

## Migration notes

- Adds the `program`, `program_member`, `program_prerequisite`, `program_competency`,
  `program_competency_course`, `program_enrollment`, and `program_credential` tables only.
- No append-only triggers added by this feature: the `ProgramCredential` row is immutable by construction
  (never updated/deleted, FR-018), matching 020/034; audit append-only is realized by 025's existing
  `migrations-extra/append_only.sql`. The 003 `OutboxEvent` / `ProcessedMessage` tables are reused.
- Soft-delete (`deletedAt`) on `Program` only (the authored aggregate, Art. IX default); enrollment uses
  a `withdrawn` status rather than a row delete, and the credential is permanent.

## Deferred (not in this slice)
- A branded, localized program-credential document (PDF + QR + object-storage reference) and a content
  hash/signature for tamper-evidence (mirrors 020's deferred document work).
- A persisted program-progress aggregate + derived TTL'd cache.
- A program-credential revoke/expiry lifecycle (FR-018 forbids invalidation today).
