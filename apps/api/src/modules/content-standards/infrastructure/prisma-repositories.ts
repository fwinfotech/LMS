import { Injectable } from '@nestjs/common';
import { getClient, Prisma } from '@repo/database';

import { isPackageStandard, type PackageStandard } from '../domain/package-standard';
import type {
  BindingRecord,
  BindingRepository,
  ContentPackageRecord,
  LaunchRecord,
  LaunchRepository,
  LearningRecordRepository,
  PackageRepository,
  PackageSessionRecord,
  PlacementRecord,
  PlacementRepository,
  ScoreRepository,
  ScoreUpsertResult,
  SessionRepository,
  ToolRecord,
  ToolRepository,
} from '../domain/ports';

const db = (): ReturnType<typeof getClient> => getClient('primary');

const isUnique = (e: unknown): boolean =>
  e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002';

const toStandard = (v: string): PackageStandard => (isPackageStandard(v) ? v : 'scorm_12');

type PackageRow = {
  id: string;
  tenantId: string;
  ownerId: string;
  lessonId: string | null;
  courseId: string;
  standard: string;
  assetId: string;
  manifest: Prisma.JsonValue | null;
  entryHref: string | null;
  graded: boolean;
  state: string;
  rejectReason: string | null;
};

const toPackage = (r: PackageRow): ContentPackageRecord => ({
  id: r.id,
  tenantId: r.tenantId,
  ownerId: r.ownerId,
  lessonId: r.lessonId,
  courseId: r.courseId,
  standard: toStandard(r.standard),
  assetId: r.assetId,
  manifest: r.manifest,
  entryHref: r.entryHref,
  graded: r.graded,
  state: r.state as ContentPackageRecord['state'],
  rejectReason: r.rejectReason,
});

@Injectable()
export class PrismaPackageRepository implements PackageRepository {
  async create(input: Omit<ContentPackageRecord, 'state' | 'rejectReason'>): Promise<void> {
    await db().contentPackage.create({
      data: {
        id: input.id,
        tenantId: input.tenantId,
        ownerId: input.ownerId,
        lessonId: input.lessonId,
        courseId: input.courseId,
        standard: input.standard,
        assetId: input.assetId,
        manifest: (input.manifest ?? Prisma.DbNull) as Prisma.InputJsonValue,
        entryHref: input.entryHref,
        graded: input.graded,
      },
    });
  }

  async findById(tenantId: string, id: string): Promise<ContentPackageRecord | null> {
    const r = await db().contentPackage.findFirst({ where: { id, tenantId, deletedAt: null } });
    return r ? toPackage(r) : null;
  }

  async findByLesson(tenantId: string, lessonId: string): Promise<ContentPackageRecord | null> {
    const r = await db().contentPackage.findFirst({
      where: { tenantId, lessonId, deletedAt: null },
    });
    return r ? toPackage(r) : null;
  }

  async findByIdSystem(id: string): Promise<ContentPackageRecord | null> {
    const r = await db().contentPackage.findFirst({ where: { id, deletedAt: null } });
    return r ? toPackage(r) : null;
  }

  async markReady(
    id: string,
    patch: { lessonId: string; entryHref: string | null; manifest: unknown; graded: boolean },
  ): Promise<void> {
    await db().contentPackage.update({
      where: { id },
      data: {
        state: 'ready',
        lessonId: patch.lessonId,
        entryHref: patch.entryHref,
        manifest: (patch.manifest ?? Prisma.DbNull) as Prisma.InputJsonValue,
        graded: patch.graded,
      },
    });
  }

  async markRejected(id: string, rejectReason: string): Promise<void> {
    await db().contentPackage.update({ where: { id }, data: { state: 'rejected', rejectReason } });
  }
}

const toSession = (r: {
  id: string;
  tenantId: string;
  packageId: string;
  lessonId: string;
  courseId: string;
  learnerId: string;
  attemptNumber: number;
  completionStatus: string;
  successStatus: string;
  scoreScaled: Prisma.Decimal | null;
  location: string | null;
  suspendData: string | null;
  completedWrittenBack: boolean;
}): PackageSessionRecord => ({
  id: r.id,
  tenantId: r.tenantId,
  packageId: r.packageId,
  lessonId: r.lessonId,
  courseId: r.courseId,
  learnerId: r.learnerId,
  attemptNumber: r.attemptNumber,
  completionStatus: r.completionStatus,
  successStatus: r.successStatus,
  scoreScaled: r.scoreScaled === null ? null : Number(r.scoreScaled),
  location: r.location,
  suspendData: r.suspendData,
  completedWrittenBack: r.completedWrittenBack,
});

@Injectable()
export class PrismaSessionRepository implements SessionRepository {
  async findOrCreate(input: {
    id: string;
    tenantId: string;
    packageId: string;
    lessonId: string;
    courseId: string;
    learnerId: string;
  }): Promise<PackageSessionRecord> {
    const existing = await db().packageSession.findFirst({
      where: { tenantId: input.tenantId, learnerId: input.learnerId, lessonId: input.lessonId },
      orderBy: { attemptNumber: 'desc' },
    });
    if (existing) return toSession(existing);
    try {
      const created = await db().packageSession.create({
        data: {
          id: input.id,
          tenantId: input.tenantId,
          packageId: input.packageId,
          lessonId: input.lessonId,
          courseId: input.courseId,
          learnerId: input.learnerId,
          attemptNumber: 1,
        },
      });
      return toSession(created);
    } catch (e) {
      if (isUnique(e)) {
        const row = await db().packageSession.findFirst({
          where: { tenantId: input.tenantId, learnerId: input.learnerId, lessonId: input.lessonId },
          orderBy: { attemptNumber: 'desc' },
        });
        if (row) return toSession(row);
      }
      throw e;
    }
  }

  async findById(tenantId: string, id: string): Promise<PackageSessionRecord | null> {
    const r = await db().packageSession.findFirst({ where: { id, tenantId } });
    return r ? toSession(r) : null;
  }

  async update(
    tenantId: string,
    id: string,
    patch: Partial<
      Pick<
        PackageSessionRecord,
        | 'completionStatus'
        | 'successStatus'
        | 'scoreScaled'
        | 'location'
        | 'suspendData'
        | 'completedWrittenBack'
      >
    >,
  ): Promise<PackageSessionRecord> {
    await db().packageSession.updateMany({
      where: { id, tenantId },
      data: {
        ...(patch.completionStatus !== undefined
          ? { completionStatus: patch.completionStatus }
          : {}),
        ...(patch.successStatus !== undefined ? { successStatus: patch.successStatus } : {}),
        ...(patch.scoreScaled !== undefined
          ? {
              scoreScaled:
                patch.scoreScaled === null ? null : new Prisma.Decimal(patch.scoreScaled),
            }
          : {}),
        ...(patch.location !== undefined ? { location: patch.location } : {}),
        ...(patch.suspendData !== undefined ? { suspendData: patch.suspendData } : {}),
        ...(patch.completedWrittenBack !== undefined
          ? { completedWrittenBack: patch.completedWrittenBack }
          : {}),
      },
    });
    const r = await db().packageSession.findFirst({ where: { id, tenantId } });
    if (!r) throw new Error('session vanished');
    return toSession(r);
  }
}

@Injectable()
export class PrismaLearningRecordRepository implements LearningRecordRepository {
  async append(input: {
    id: string;
    tenantId: string;
    packageSessionId: string;
    actorMbox: string | null;
    verbId: string;
    statement: unknown;
  }): Promise<void> {
    try {
      await db().learningRecord.create({
        data: {
          id: input.id,
          tenantId: input.tenantId,
          packageSessionId: input.packageSessionId,
          actorMbox: input.actorMbox,
          verbId: input.verbId,
          statement: input.statement as Prisma.InputJsonValue,
        },
      });
    } catch (e) {
      if (isUnique(e)) return; // duplicate statement id — append-only no-op
      throw e;
    }
  }

  async listForSession(
    tenantId: string,
    packageSessionId: string,
  ): Promise<ReadonlyArray<{ verbId: string; statement: unknown }>> {
    const rows = await db().learningRecord.findMany({
      where: { tenantId, packageSessionId },
      orderBy: { storedAt: 'asc' },
    });
    return rows.map((r) => ({ verbId: r.verbId, statement: r.statement }));
  }
}

@Injectable()
export class PrismaToolRepository implements ToolRepository {
  async create(input: ToolRecord): Promise<void> {
    await db().externalToolRegistration.create({ data: input });
  }
  async findById(tenantId: string, id: string): Promise<ToolRecord | null> {
    return db().externalToolRegistration.findFirst({ where: { id, tenantId, deletedAt: null } });
  }
  async findByIssuerClient(
    tenantId: string,
    issuer: string,
    clientId: string,
  ): Promise<ToolRecord | null> {
    return db().externalToolRegistration.findFirst({
      where: { tenantId, issuer, clientId, deletedAt: null },
    });
  }
}

@Injectable()
export class PrismaPlacementRepository implements PlacementRepository {
  async create(input: PlacementRecord): Promise<void> {
    await db().toolPlacement.create({
      data: {
        ...input,
        customClaims: (input.customClaims ?? Prisma.DbNull) as Prisma.InputJsonValue,
      },
    });
  }
  async findById(tenantId: string, id: string): Promise<PlacementRecord | null> {
    const r = await db().toolPlacement.findFirst({ where: { id, tenantId, deletedAt: null } });
    return r
      ? {
          id: r.id,
          tenantId: r.tenantId,
          toolId: r.toolId,
          lessonId: r.lessonId,
          courseId: r.courseId,
          resourceLinkId: r.resourceLinkId,
          customClaims: r.customClaims,
        }
      : null;
  }
  async setCustomClaims(tenantId: string, id: string, customClaims: unknown): Promise<void> {
    await db().toolPlacement.updateMany({
      where: { id, tenantId },
      data: { customClaims: (customClaims ?? Prisma.DbNull) as Prisma.InputJsonValue },
    });
  }
}

@Injectable()
export class PrismaLaunchRepository implements LaunchRepository {
  async create(input: LaunchRecord): Promise<void> {
    await db().toolLaunch.create({ data: input });
  }
  async findById(tenantId: string, id: string): Promise<LaunchRecord | null> {
    return db().toolLaunch.findFirst({ where: { id, tenantId } }) as Promise<LaunchRecord | null>;
  }
  async findByNonce(nonce: string): Promise<LaunchRecord | null> {
    return db().toolLaunch.findFirst({ where: { nonce } }) as Promise<LaunchRecord | null>;
  }
  async findByIdSystem(id: string): Promise<LaunchRecord | null> {
    return db().toolLaunch.findFirst({ where: { id } }) as Promise<LaunchRecord | null>;
  }
  async setStatus(tenantId: string, id: string, status: LaunchRecord['status']): Promise<void> {
    await db().toolLaunch.updateMany({ where: { id, tenantId }, data: { status } });
  }
}

@Injectable()
export class PrismaBindingRepository implements BindingRepository {
  async create(input: BindingRecord): Promise<void> {
    await db().gradableBinding.create({ data: input });
  }
  async find(
    tenantId: string,
    activityType: 'package' | 'tool',
    activityId: string,
  ): Promise<BindingRecord | null> {
    const r = await db().gradableBinding.findFirst({
      where: { tenantId, activityType, activityId },
    });
    return r
      ? {
          id: r.id,
          tenantId: r.tenantId,
          activityType: r.activityType as 'package' | 'tool',
          activityId: r.activityId,
          gradebookItemId: r.gradebookItemId,
          autoCreated: r.autoCreated,
        }
      : null;
  }
}

@Injectable()
export class PrismaScoreRepository implements ScoreRepository {
  async upsert(input: {
    id: string;
    tenantId: string;
    attemptId: string;
    gradebookItemId: string;
    scoreScaled: number;
  }): Promise<ScoreUpsertResult> {
    const existing = await db().scoreLine.findFirst({
      where: {
        tenantId: input.tenantId,
        attemptId: input.attemptId,
        gradebookItemId: input.gradebookItemId,
      },
    });
    if (existing) {
      const prev = Number(existing.scoreScaled);
      // Replay of the SAME finalized result → no-op (INV-2). A legitimately different score for the same
      // attempt supersedes (latest authenticated result), never producing a second grade.
      if (existing.finalized && prev === input.scoreScaled) {
        return { shouldWriteBack: false };
      }
      await db().scoreLine.update({
        where: { id: existing.id },
        data: { scoreScaled: new Prisma.Decimal(input.scoreScaled), finalized: false },
      });
      return { shouldWriteBack: true };
    }
    try {
      await db().scoreLine.create({
        data: {
          id: input.id,
          tenantId: input.tenantId,
          attemptId: input.attemptId,
          gradebookItemId: input.gradebookItemId,
          scoreScaled: new Prisma.Decimal(input.scoreScaled),
        },
      });
      return { shouldWriteBack: true };
    } catch (e) {
      if (isUnique(e)) return { shouldWriteBack: false }; // concurrent replay collapsed to one line
      throw e;
    }
  }

  async markFinalized(tenantId: string, attemptId: string, gradebookItemId: string): Promise<void> {
    await db().scoreLine.updateMany({
      where: { tenantId, attemptId, gradebookItemId },
      data: { finalized: true },
    });
  }
}
