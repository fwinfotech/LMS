# Data Model: Certificates

**Feature ID:** `020-certificates`

> Grounds the spec's entities in the actual implementation. The source prompt envisioned separate
> `completion_criteria` / `certificate_document` / `revocation_record` models; the slice folded these into
> a single `certificate` row (completion is read live from 016 progress; revocation is status + reason; no
> document exists). Deviations are noted inline and in `plan.md`.

## Aggregate: Certificate

The single aggregate root. A credential for one (tenant, course, learner).

**Snapshot fields** (`CertificateSnapshot` in `domain/certificate.ts`):
- `id` — UUIDv7 (string).
- `tenantId` — owning organization (Art. IV).
- `courseId` — the completed course.
- `learnerId` — the recipient.
- `serial` — public, non-enumerable verification code (24 hex chars = 12 random bytes).
- `status` — `issued | revoked`.
- `issuedAt` — issue date/time (UTC; rendered region-correct downstream).
- `revokedAt` — set on revocation, else `null`.
- `revokeReason` — recorded reason (≤500 chars), else `null`.

**Behavior:**
- `Certificate.issue({ id, tenantId, courseId, learnerId, serial, occurredAt })` → new aggregate in
  `issued` status; emits `CertificateIssued`.
- `revoke(reason, now)` → idempotent: returns immediately if already `revoked`; otherwise sets
  `status=revoked`, `revokedAt`, `revokeReason`; emits `CertificateRevoked`.
- `rehydrate(snapshot)` / `snapshot()` for persistence.

## Value objects (lightweight)
- **Serial / public verification code:** 24-hex string from `randomBytes(12)`; globally unique;
  non-guessable (the anti-enumeration primitive). Not a separate class — a string field with a uniqueness
  guarantee.
- **CertificateStatus:** union `'issued' | 'revoked'`.

## Completion check (read-only, not stored)
The earned-criteria rule is evaluated live at issuance via `ProgressService.computeFor(tenant, learner,
course)`: a certificate is earned only when `total > 0 && percentage === 100`. No per-course
`completion_criteria` row exists in this slice; a grade-threshold rule is a deferred follow-up.

## Invariants
- **INV-1 (Art. II GATE) — no certificate before completion:** `issue` throws `CertificateNotEarnedError`
  (403) when course progress is below 100% or the course has no lessons.
- **INV-2 (Art. II) — single active certificate per learner+course:** enforced by the DB unique constraint
  `@@unique(tenant_id, course_id, learner_id)`, plus a read-before-create and a catch-and-return-winner on
  the constraint violation (race-safe).
- **INV-3 — revocation honored & non-enumerable verification:** a revoked certificate verifies as not
  valid; an unknown serial returns only `{ valid: false }`.
- **Tenant isolation (Art. IV):** all queries except the public `findBySerial` carry `tenantId`.

## Domain events (via transactional outbox — Art. VII/XIV)
- **`CertificateIssued`** — payload `{ certificateId, courseId, learnerId }`, `tenantId`, `occurredAt`.
  Consumed downstream by 024 gamification / 021 notifications.
- **`CertificateRevoked`** — payload `{ certificateId, courseId, learnerId }`, `tenantId`, `occurredAt`.
Both are appended (`appendToOutbox`) in the same `$transaction` as the certificate write
(`aggregateType: 'Certificate'`).

## Prisma model (`packages/database/prisma/schema.prisma`)
```prisma
model Certificate {
  id           String    @id @default(uuid(7)) @db.Uuid
  tenantId     String    @map("tenant_id") @db.Uuid
  courseId     String    @map("course_id") @db.Uuid
  learnerId    String    @map("learner_id") @db.Uuid
  serial       String    @unique // public, non-enumerable verification code
  status       String    @default("issued") // issued | revoked
  issuedAt     DateTime  @default(now()) @map("issued_at")
  revokedAt    DateTime? @map("revoked_at")
  revokeReason String?   @map("revoke_reason")

  @@unique([tenantId, courseId, learnerId])
  @@index([tenantId, learnerId])
  @@map("certificate")
}
```

## Indexes
- `serial @unique` — backs the hot public verification lookup (`findBySerial`) and serial uniqueness.
- `@@unique(tenant_id, course_id, learner_id)` — enforces single active certificate + backs
  `findByLearnerCourse`.
- `@@index(tenant_id, learner_id)` — backs `listByLearner` (learner's certificate list, issued-desc).

## Audit (Art. II/IX)
Issuance writes `certificate.issued` and revocation writes `certificate.revoked` to the append-only,
hash-chained audit trail (025), with `{ actorId, resource: 'certificate', resourceId, occurredAt }` and
issue metadata `{ courseId, learnerId }` (no serial, no PII).

## Deferred (not in this slice)
- `certificate_document` (branded PDF + QR + object-storage reference + prepared/in-progress state).
- `revocation_record` as a separate entity (folded into status + `revokeReason` on the row).
- `completion_criteria` per-course rule (grade-threshold combinations).
- Content hash / signature value objects for cryptographic tamper-evidence.
