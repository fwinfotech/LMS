import { randomBytes, randomUUID } from 'node:crypto';

import { getClient } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';

type DbClient = ReturnType<typeof getClient>;
type TxClient = Parameters<Parameters<DbClient['$transaction']>[0]>[0];

/** Postgres unique-violation (Prisma P2002) without binding to the Prisma error class. */
const isUniqueViolation = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && 'code' in e && (e as { code?: unknown }).code === 'P2002';

interface MemberRow {
  readonly courseId: string;
  readonly required: boolean;
}

/** Map each member course to its prerequisite course ids. */
const prereqsByCourse = (
  edges: ReadonlyArray<{ courseId: string; requiresCourseId: string }>,
): Map<string, string[]> => {
  const map = new Map<string, string[]>();
  for (const e of edges) {
    const list = map.get(e.courseId) ?? [];
    list.push(e.requiresCourseId);
    map.set(e.courseId, list);
  }
  return map;
};

const isUnlocked = (prereqs: readonly string[], completed: ReadonlySet<string>): boolean =>
  prereqs.every((p) => completed.has(p));

const isProgramComplete = (
  requiredCourseIds: readonly string[],
  completed: ReadonlySet<string>,
): boolean => requiredCourseIds.length > 0 && requiredCourseIds.every((c) => completed.has(c));

/** Issue the spanning program credential idempotently + emit ProgramCompleted once, in one tx. */
const issueProgramCredential = async (
  db: DbClient,
  tenantId: string,
  programId: string,
  learnerId: string,
): Promise<void> => {
  const id = randomUUID();
  const issuedAt = new Date();
  try {
    await db.$transaction(async (tx: TxClient) => {
      await tx.programCredential.create({
        data: {
          id,
          tenantId,
          programId,
          learnerId,
          serial: randomBytes(12).toString('hex'),
          issuedAt,
        },
      });
      await appendToOutbox(
        tx,
        {
          name: 'ProgramCompleted',
          occurredAt: issuedAt,
          tenantId,
          payload: { programId, learnerId, credentialId: id, completedAt: issuedAt.toISOString() },
        },
        { aggregateType: 'ProgramCredential', aggregateId: id, tenantId },
      );
    });
  } catch (e) {
    if (isUniqueViolation(e)) return; // already issued — idempotent no-op, no second event
    throw e;
  }
};

/**
 * 051 — the program side of `CourseCompleted` (driven by the single-owner subscriber, Art. XIV). For each
 * program in this tenant whose member set contains the completed course, recompute the learner's
 * standing: grant newly-unlocked members through 015 (the enrollment row — the same access authority),
 * and — once every REQUIRED member is in the learner's 034 latch set — issue exactly one latched program
 * credential. LATCH (FR-018): a program for which a credential already exists is skipped entirely (never
 * re-evaluated, never re-granted). All effects are idempotent on their natural keys, so a redelivery
 * double-issues nothing even if it slips past the subscriber's runOnce dedup.
 */
export const recomputeProgramsForCourseCompletion = async (
  db: DbClient,
  tenantId: string,
  learnerId: string,
  courseId: string,
): Promise<void> => {
  const membershipRows = await db.programMember.findMany({
    where: { tenantId, courseId },
    select: { programId: true },
  });
  const programIds = [...new Set(membershipRows.map((m) => m.programId))];
  if (programIds.length === 0) return;

  // The learner's authoritative completion set (034 latch) — single source of "course done".
  const completedRows = await db.courseCompletion.findMany({
    where: { tenantId, learnerId },
    select: { courseId: true },
  });
  const completed = new Set(completedRows.map((r) => r.courseId));

  for (const programId of programIds) {
    // LATCH: once issued, never re-evaluate (no grants, no re-issue) — FR-018.
    const existingCredential = await db.programCredential.findFirst({
      where: { tenantId, programId, learnerId },
      select: { id: true },
    });
    if (existingCredential) continue;

    // Only act for an actively-enrolled learner.
    const enrollment = await db.programEnrollment.findFirst({
      where: { tenantId, programId, learnerId, status: 'active' },
      select: { id: true },
    });
    if (!enrollment) continue;

    const members: MemberRow[] = await db.programMember.findMany({
      where: { tenantId, programId },
      select: { courseId: true, required: true },
    });
    const prereqRows = await db.programPrerequisite.findMany({
      where: { tenantId, programId },
      select: { courseId: true, requiresCourseId: true },
    });
    const prereqs = prereqsByCourse(prereqRows);

    // Grant every currently-unlocked member through 015 (idempotent enroll). A still-gated member is
    // never granted (FR-007). The program never writes course access except via this enrollment row.
    for (const m of members) {
      if (isUnlocked(prereqs.get(m.courseId) ?? [], completed)) {
        await grantCourseAccess(db, tenantId, learnerId, m.courseId);
      }
    }

    // Issue the credential iff the REQUIRED set is complete (GATE, no-cert-before-completion).
    const requiredCourseIds = members.filter((m) => m.required).map((m) => m.courseId);
    if (isProgramComplete(requiredCourseIds, completed)) {
      await issueProgramCredential(db, tenantId, programId, learnerId);
    }
  }
};

/**
 * Grant per-course access through 015's enrollment record (FR-007 — the program does not bypass 015).
 * Idempotent on the (tenant, course, learner) unique; a published-course/entitlement decision belongs to
 * 015 but the worker recompute grants the simple enrollment row (the same row 015 self-enroll creates).
 */
const grantCourseAccess = async (
  db: DbClient,
  tenantId: string,
  learnerId: string,
  courseId: string,
): Promise<void> => {
  try {
    await db.enrollment.create({
      data: { id: randomUUID(), tenantId, courseId, learnerId, status: 'active' },
    });
  } catch (e) {
    if (isUniqueViolation(e)) return; // already enrolled — idempotent no-op
    throw e;
  }
};
