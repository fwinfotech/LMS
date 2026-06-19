# Data Model: Content Interoperability (SCORM / xAPI / LTI)

**Feature ID:** `052-content-standards`

All entities are tenant-scoped (Art. IV) with tenant-aware indexes, soft-delete by default (Art. IX),
and route their sensitive actions through the append-only `AuditRecord` chain (Art. II/IX). New lesson
content kinds (`scorm`, `lti`) extend 012's existing block model by reference only — package/tool bytes
and runtime state live in this module's tables, never inline in the lesson.

## Entities

### ContentPackage
An imported SCORM 1.2 / 2004 or xAPI package belonging to one organization, mapped onto one lesson.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope (Art. IV) |
| `ownerId` | UUID | the instructor who imported it (resource-scoped authz) |
| `lessonId` | UUID \| null | the lesson it becomes a block of (set once mapped) |
| `courseId` | UUID | denormalized for the per-course read + completion write-back |
| `standard` | enum `scorm_12` \| `scorm_2004` \| `xapi` | derived from the manifest (FR-001/002) |
| `assetId` | UUID | the 013 `MediaAsset` holding the uploaded package bytes (D2) |
| `manifest` | JSONB \| null | Zod-validated, manifest-derived structure (activities, launch href, score model) |
| `entryHref` | string \| null | the launch entry point (first/declared SCO or `tincan.xml` launch) |
| `graded` | boolean | manifest declares a mastery/score model → drives auto gradebook item (D11) |
| `state` | enum `processing` \| `ready` \| `rejected` | lifecycle (D2); `rejected` carries `rejectReason` |
| `rejectReason` | string \| null | machine-readable code on rejection (FR-003) |
| `createdAt` / `updatedAt` / `deletedAt` | timestamp (UTC) | soft-delete (Art. IX) |

### PackageSession  *(Attempt)*
A single learner's run of an imported package — the persisted standard run-time data model.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key (also the `attemptId` used by `ScoreLine`) |
| `tenantId` | UUID | organization scope |
| `packageId` | UUID | the `ContentPackage` |
| `lessonId` | UUID | the lesson activity |
| `learnerId` | UUID | the running learner |
| `attemptNumber` | int | 1-based; unique with `(tenant, learner, lesson)` |
| `completionStatus` | enum `incomplete` \| `completed` \| `unknown` | SCORM `cmi.completion_status` / derived xAPI |
| `successStatus` | enum `passed` \| `failed` \| `unknown` | SCORM `cmi.success_status` / derived xAPI |
| `scoreScaled` | decimal \| null | normalized `[0,1]` score (FR-006); maps to the gradebook item |
| `location` | string \| null | resume bookmark (`cmi.location`) |
| `suspendData` | text \| null | opaque resume blob (`cmi.suspend_data`) — bounded size |
| `completedWrittenBack` | boolean | guards the single 016 completion write-back per attempt (D5) |
| `createdAt` / `updatedAt` | timestamp (UTC) | |

### LearningRecord  *(xAPI Statement)*
A recorded xAPI statement for xAPI content, in the per-org learning record store (D8).

| Field | Type | Notes |
|---|---|---|
| `id` | UUID | the statement id (client-supplied, validated; server-assigned if absent) |
| `tenantId` | UUID | organization scope (per-org LRS) |
| `packageSessionId` | UUID | the attempt the statement belongs to |
| `actorMbox` | string \| null | actor identifier (pseudonymizable for erasure, Art. VI) |
| `verbId` | string | the verb IRI (`completed`/`passed`/`scored`/…) |
| `statement` | JSONB | the full Zod-validated statement |
| `storedAt` | timestamp (UTC) | append moment |

### ExternalToolRegistration
An LTI 1.3 tool an organization may launch (admin-registered).

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope |
| `issuer` | string | the tool's platform issuer identifier |
| `clientId` | string | OIDC client id for this tool |
| `loginUrl` | string | tool OIDC login-initiation endpoint |
| `launchUrl` | string | tool target-link launch endpoint |
| `deepLinkUrl` | string \| null | content-selection (Deep Linking) endpoint (FR-012, optional) |
| `jwksUrl` | string | the tool's public JWKS (verifies Deep Linking + AGS) |
| `agsEnabled` | boolean | tool returns scores → drives auto gradebook item (FR-013/016) |
| `createdAt` / `updatedAt` / `deletedAt` | timestamp (UTC) | soft-delete |

### ToolPlacement
A registered tool placed into a lesson (with an optional deep-linked resource).

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | referenced by the lesson `lti` block |
| `tenantId` | UUID | organization scope |
| `toolId` | UUID | the `ExternalToolRegistration` |
| `lessonId` | UUID | the lesson it is placed in |
| `courseId` | UUID | denormalized for write-back |
| `resourceLinkId` | string | stable per-placement `resource_link.id` claim |
| `customClaims` | JSONB \| null | deep-link-selected resource / custom parameters |
| `createdAt` / `updatedAt` / `deletedAt` | timestamp (UTC) | |

### ToolLaunch
A record of a learner launching a placed tool (asserts identity; carries replay protection).

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key (the `attemptId` for tool scores) |
| `tenantId` | UUID | organization scope |
| `placementId` | UUID | the `ToolPlacement` |
| `learnerId` | UUID | the launching learner |
| `nonce` | string | one-time launch nonce (replay protection, Art. V) |
| `state` | string | OIDC `state` round-tripped through the tool |
| `status` | enum `initiated` \| `launched` \| `rejected` | launch outcome (FR-011/014) |
| `createdAt` | timestamp (UTC) | |

### GradableBinding
Binds one gradable activity (package or placement) to exactly one gradebook item (D11, FR-016).

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope |
| `activityType` | enum `package` \| `tool` | which activity |
| `activityId` | UUID | the `ContentPackage` / `ToolPlacement` id |
| `gradebookItemId` | UUID | the bound 017/019 gradebook item (auto-created or instructor-chosen) |
| `autoCreated` | boolean | true when the binding's item was auto-created on import/placement |
| `createdAt` / `updatedAt` | timestamp (UTC) | |

### ScoreLine  *(Returned Score)*
A score reported by a package or tool for one attempt, written back once to one gradebook item.

| Field | Type | Notes |
|---|---|---|
| `id` | UUID v7 | primary key |
| `tenantId` | UUID | organization scope |
| `attemptId` | UUID | the `PackageSession` / `ToolLaunch` id |
| `gradebookItemId` | UUID | the bound gradebook item (from `GradableBinding`) |
| `scoreScaled` | decimal | normalized `[0,1]` reported score |
| `finalized` | boolean | true once written through 019; replays are no-ops (D6) |
| `createdAt` / `updatedAt` | timestamp (UTC) | `updatedAt` advances on a legitimate superseding result |

## Value objects

- **ScaledScore** — a normalized score in `[0, 1]`; clamps and is the single currency both SCORM
  `cmi.score.scaled`, derived xAPI `result.score.scaled`, and LTI AGS `scoreGiven/scoreMaximum` map into
  before write-back, so the gradebook item sees one consistent shape (FR-009/013).
- **PackageStandard** — `scorm_12 | scorm_2004 | xapi`, derived from the manifest; gates which runtime
  adapter and completion-derivation path applies.
- **LaunchClaims** — the validated LTI launch claim set (`sub`, `roles`, `context`, `resource_link`,
  `nonce`) asserted to the tool; constructed only from the authenticated principal + placement (D7/D12).

## Read models

- **PlayablePackageView** — `{ packageId, standard, entryHref, signedAssetBaseUrl, session }` returned to
  the learner runtime: a time-limited delivery base (013 signed download) plus the resumed
  `PackageSession` (location/suspendData) so the player resumes where the learner left off (SC-004).
- **ImportStatusView** — `{ packageId, state, rejectReason, lessonId }` for the instructor to poll the
  async import (D2).

## Invariants

- **At-most-once completion write-back per attempt** — a `PackageSession` writes 016 completion at most
  once, guarded by `completedWrittenBack` *and* by 016's own `(tenant, learner, lesson)` unique index
  (D5); replayed runtime commits are no-ops (FR-008, SC-002).
- **Exactly-once-effective score write-back** — `ScoreLine` is unique on `(tenantId, attemptId,
  gradebookItemId)`; a replay of the same result is a no-op, and a finalized grade is not overwritten
  except by a legitimately superseding result for the *same* attempt — never a second grade
  (D6, FR-009/013, SC-002).
- **Fail-closed gradebook binding** — a `ScoreLine` is accepted only when a `GradableBinding` to exactly
  one gradebook item exists; an unbound returned score is rejected and audited, never written
  (D11, FR-016, SC-007).
- **No playable package before clean** — a learner may open a `ContentPackage` only when it is `ready`
  *and* its backing `MediaAsset` is `available` (scan-passed); a `rejected`/`processing` package yields no
  playable lesson (D2, FR-003/004/005, SC-005).
- **Authenticated launch/score only** — a launch, statement, or AGS score that fails identity/signature
  validation is rejected and recorded, writing nothing to progress or grades (FR-014, SC-007).
- **Tenant isolation** — every package/session/record/tool/launch/score read/write filters by
  `tenantId`, derived from the authenticated launch/session, not from client input (FR-015, SC-006).

## Domain events

- **PackageImported** — appended to the 003 outbox when import completes (`state → ready`). Payload:
  `{ packageId, lessonId, courseId, standard }`. Single owner (this feature); available to notifications.
- **LessonCompleted** — **not a new event** — the slice calls 016's `ProgressService.recordCompletion`,
  which owns and emits `LessonCompleted` via the outbox (D5, Art. XIV). This slice adds no second
  completion event.
- **ScoreReturned** — appended to the outbox when a `ScoreLine` is accepted and finalized through 019.
  Payload: `{ attemptId, gradebookItemId, scoreScaled }` (no PII). The 019 grading path owns the
  `grade.finalized` `AuditRecord`; this event is for downstream notification/analytics consumers only.

## Prisma models

```prisma
enum PackageStandard {
  scorm_12
  scorm_2004
  xapi
}

model ContentPackage {
  id           String          @id @default(uuid(7)) @db.Uuid
  tenantId     String          @map("tenant_id") @db.Uuid
  ownerId      String          @map("owner_id") @db.Uuid
  lessonId     String?         @map("lesson_id") @db.Uuid
  courseId     String          @map("course_id") @db.Uuid
  standard     PackageStandard
  assetId      String          @map("asset_id") @db.Uuid
  manifest     Json?
  entryHref    String?         @map("entry_href")
  graded       Boolean         @default(false)
  state        String          @default("processing")
  rejectReason String?         @map("reject_reason")
  createdAt    DateTime        @default(now()) @map("created_at")
  updatedAt    DateTime        @updatedAt @map("updated_at")
  deletedAt    DateTime?       @map("deleted_at")

  @@index([tenantId, courseId])
  @@index([tenantId, lessonId])
  @@map("content_package")
}

model PackageSession {
  id                   String   @id @default(uuid(7)) @db.Uuid
  tenantId             String   @map("tenant_id") @db.Uuid
  packageId            String   @map("package_id") @db.Uuid
  lessonId             String   @map("lesson_id") @db.Uuid
  learnerId            String   @map("learner_id") @db.Uuid
  attemptNumber        Int      @map("attempt_number")
  completionStatus     String   @default("incomplete") @map("completion_status")
  successStatus        String   @default("unknown") @map("success_status")
  scoreScaled          Decimal? @map("score_scaled") @db.Decimal(5, 4)
  location             String?
  suspendData          String?  @map("suspend_data")
  completedWrittenBack Boolean  @default(false) @map("completed_written_back")
  createdAt            DateTime @default(now()) @map("created_at")
  updatedAt            DateTime @updatedAt @map("updated_at")

  @@unique([tenantId, learnerId, lessonId, attemptNumber])
  @@index([tenantId, packageId])
  @@map("package_session")
}

model LearningRecord {
  id               String   @id @db.Uuid
  tenantId         String   @map("tenant_id") @db.Uuid
  packageSessionId String   @map("package_session_id") @db.Uuid
  actorMbox        String?  @map("actor_mbox")
  verbId           String   @map("verb_id")
  statement        Json
  storedAt         DateTime @default(now()) @map("stored_at")

  @@index([tenantId, packageSessionId])
  @@map("learning_record")
}

model ExternalToolRegistration {
  id          String    @id @default(uuid(7)) @db.Uuid
  tenantId    String    @map("tenant_id") @db.Uuid
  issuer      String
  clientId    String    @map("client_id")
  loginUrl    String    @map("login_url")
  launchUrl   String    @map("launch_url")
  deepLinkUrl String?   @map("deep_link_url")
  jwksUrl     String    @map("jwks_url")
  agsEnabled  Boolean   @default(false) @map("ags_enabled")
  createdAt   DateTime  @default(now()) @map("created_at")
  updatedAt   DateTime  @updatedAt @map("updated_at")
  deletedAt   DateTime? @map("deleted_at")

  @@unique([tenantId, issuer, clientId])
  @@map("external_tool_registration")
}

model ToolPlacement {
  id             String    @id @default(uuid(7)) @db.Uuid
  tenantId       String    @map("tenant_id") @db.Uuid
  toolId         String    @map("tool_id") @db.Uuid
  lessonId       String    @map("lesson_id") @db.Uuid
  courseId       String    @map("course_id") @db.Uuid
  resourceLinkId String    @map("resource_link_id")
  customClaims   Json?     @map("custom_claims")
  createdAt      DateTime  @default(now()) @map("created_at")
  updatedAt      DateTime  @updatedAt @map("updated_at")
  deletedAt      DateTime? @map("deleted_at")

  @@index([tenantId, lessonId])
  @@map("tool_placement")
}

model ToolLaunch {
  id          String   @id @default(uuid(7)) @db.Uuid
  tenantId    String   @map("tenant_id") @db.Uuid
  placementId String   @map("placement_id") @db.Uuid
  learnerId   String   @map("learner_id") @db.Uuid
  nonce       String
  state       String
  status      String   @default("initiated")
  createdAt   DateTime @default(now()) @map("created_at")

  @@unique([tenantId, nonce])
  @@index([tenantId, placementId, learnerId])
  @@map("tool_launch")
}

model GradableBinding {
  id              String   @id @default(uuid(7)) @db.Uuid
  tenantId        String   @map("tenant_id") @db.Uuid
  activityType    String   @map("activity_type")
  activityId      String   @map("activity_id") @db.Uuid
  gradebookItemId String   @map("gradebook_item_id") @db.Uuid
  autoCreated     Boolean  @default(true) @map("auto_created")
  createdAt       DateTime @default(now()) @map("created_at")
  updatedAt       DateTime @updatedAt @map("updated_at")

  @@unique([tenantId, activityType, activityId])
  @@map("gradable_binding")
}

model ScoreLine {
  id              String   @id @default(uuid(7)) @db.Uuid
  tenantId        String   @map("tenant_id") @db.Uuid
  attemptId       String   @map("attempt_id") @db.Uuid
  gradebookItemId String   @map("gradebook_item_id") @db.Uuid
  scoreScaled     Decimal  @map("score_scaled") @db.Decimal(5, 4)
  finalized       Boolean  @default(false)
  createdAt       DateTime @default(now()) @map("created_at")
  updatedAt       DateTime @updatedAt @map("updated_at")

  @@unique([tenantId, attemptId, gradebookItemId])
  @@map("score_line")
}
```

The 012 `content_block` `kind` set is widened to include `scorm` and `lti`; the block's existing nullable
reference column carries the `packageId` / `toolPlacementId` (no schema change beyond the allowed-kinds
validation in `content-block.ts`). No package/tool bytes are stored on the block.

## Indexes

- `ContentPackage @@index([tenantId, courseId])` / `([tenantId, lessonId])` — per-course / per-lesson reads.
- `PackageSession @@unique([tenantId, learnerId, lessonId, attemptNumber])` — one row per attempt; powers
  resume and the at-most-once completion guard.
- `LearningRecord @@index([tenantId, packageSessionId])` — derive completion/score from an attempt's
  statements.
- `ExternalToolRegistration @@unique([tenantId, issuer, clientId])` — one registration per tool per org.
- `ToolLaunch @@unique([tenantId, nonce])` — one-time nonce, replay protection.
- `GradableBinding @@unique([tenantId, activityType, activityId])` — exactly one binding per activity
  (fail-closed enforcement).
- `ScoreLine @@unique([tenantId, attemptId, gradebookItemId])` — idempotent score write-back key (D6).

## Migration notes

- One Prisma migration adds the eight tables and the `PackageStandard` enum, plus the `content_block`
  `kind` check widening. Reuses the 003 `outbox_event` table (no new outbox table) and the 013
  `media_asset` table (packages reference it by `assetId`).
- No new append-only triggers: audit stays in the shared `audit_log` (013/019 pattern) governed by the
  existing `prisma/migrations-extra/append_only.sql`. `LearningRecord` is append-only in use (insert-only;
  soft-delete only via retention 026) but does not need a DB trigger.
- All new tables default to soft-delete where the entity is mutable (`ContentPackage`,
  `ExternalToolRegistration`, `ToolPlacement`); `PackageSession`/`LearningRecord`/`ToolLaunch`/`ScoreLine`
  are attempt/event records retained for audit (no `deletedAt`).
