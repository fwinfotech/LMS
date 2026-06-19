# Data Model: Enrollments & Access

**Feature ID:** `015-enrollments-access`

## Aggregates & entities

### Enrollment (aggregate root) — the learner→course access relationship (Art. II/IV)
- `id: string` (UUID v7) — stable identifier.
- `tenantId: string` — the one organization the enrollment belongs to (isolation boundary).
- `courseId: string` — the course access is granted to (same organization).
- `learnerId: string` — the learner granted access (same organization).
- `status: 'active' | 'withdrawn'` — `active` grants access; `withdrawn` is inactive but retained.
- `enrolledAt: Date` — when the (re)enrollment became active.
- `withdrawnAt: Date | null` — when it was withdrawn (null while active).
- Behavior: `enroll` (factory → `active`, emits `LearnerEnrolled`), `reactivate(now)`
  (withdrawn → active, re-emits `LearnerEnrolled`; no-op if already active), `withdraw(now)`
  (active → withdrawn, emits `LearnerWithdrawn`; no-op if already withdrawn), `snapshot`, `rehydrate`.

## Value objects / ports
- **CourseLookupPort** — `isPublished(tenantId, courseId): Promise<boolean>` — the minimal course read at
  enroll time (a learner may only enroll in a published course in their tenant). Implemented over the 011
  course read model.
- **EntitlementPort** (from 008) — `isAllowed(tenantId, accountId, resource): Promise<boolean>` —
  consulted before completing an enrollment; default-allow until 029 (billing) supplies a paywall
  implementation. The course id is passed as the `resource`.
- **Access decision** — `isEnrolled(tenantId, learnerId, courseId): Promise<boolean>` exposed by
  `EnrollmentsService`; the reusable check content/progress features (012/016) call to gate course
  material (no other feature re-derives access).

## Invariants
- **One organization (Art. II/IV):** `enrollment.tenantId` is the single owning org; the learner and the
  course are verified to belong to that tenant at enroll time (published-in-tenant lookup), and every
  read/write filters by `tenantId`. No cross-tenant enrollment can be created, read, or modified.
  (Proven by `test:invariants:gate`.)
- **At most one enrollment per (tenant, course, learner):** enforced by `@@unique([tenantId, courseId,
  learnerId])`; repeated enrollment reactivates the existing row rather than creating a second.
  (Proven by `test:invariants:gate`.)
- **Idempotent / race-safe enroll:** reactivate-existing on the happy path; on a lost create race the
  unique-constraint violation is caught and the race winner is returned.
- **Eligibility at enroll time:** course must exist + be published in the tenant (else
  `CourseNotEnrollableError`, 404) and the entitlement port must allow (else `EntitlementDeniedError`,
  403, default-allow when no rule applies).
- **Status state machine:** `active ↔ withdrawn`; re-enroll from `withdrawn` is allowed and reactivates
  the same row; withdraw preserves history (no delete).

## Domain events (via the transactional outbox — single owner; Art. XIV)
- `LearnerEnrolled` — emitted on new enroll and on reactivate; payload `{ enrollmentId, courseId,
  learnerId }` (+ `tenantId`, `occurredAt` on the envelope). Exactly once per new/reactivated enrollment.
- `LearnerWithdrawn` — emitted on withdraw; payload `{ enrollmentId, courseId, learnerId }`.
- Events are drained from `enrollment.pullEvents()` and written via `appendToOutbox(tx, ev, {
  aggregateType: 'Enrollment', aggregateId, tenantId })` inside the same transaction as the row write.

## Audit (Art. II/IX)
- `enrollment.enrolled` and `enrollment.withdrawn` are recorded via the shared `AuditRecordPort`
  (append-only, hash-chained) with actor, resource `enrollment`, resourceId, and `{ courseId, learnerId }`
  metadata.

## Prisma model (`packages/database/prisma/schema.prisma`)
```prisma
model Enrollment {
  id          String    @id @default(uuid(7)) @db.Uuid
  tenantId    String    @map("tenant_id") @db.Uuid
  courseId    String    @map("course_id") @db.Uuid
  learnerId   String    @map("learner_id") @db.Uuid
  status      String    @default("active") // active | withdrawn
  enrolledAt  DateTime  @default(now()) @map("enrolled_at")
  withdrawnAt DateTime? @map("withdrawn_at")

  @@unique([tenantId, courseId, learnerId])
  @@index([tenantId, learnerId])
  @@index([tenantId, courseId])
  @@map("enrollment")
}
```

## Indexes
- `enrollment(tenant_id, course_id, learner_id)` **unique** — at-most-one enrollment per learner-course;
  the idempotency / race-safety guarantee.
- `enrollment(tenant_id, learner_id)` — the learner's own enrollment list (`/me/enrollments`).
- `enrollment(tenant_id, course_id)` — course-scoped reads (roster, future admin list).

## Deferred (not modeled in the current build — see spec Assumptions)
- `origin` (self / admin / invite) attribute — invitation-based enrollment is out of MVP scope.
- per-course capacity / waitlist columns — no capacity model at launch.
- a dedicated transfer operation — transfer = withdraw + re-enroll.
