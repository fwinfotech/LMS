import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';
import { appendToOutbox } from '@repo/jobs';

import { Enrollment, type EnrollmentSnapshot, type EnrollmentStatus } from '../domain/enrollment';
import type { CourseLookupPort, EnrollmentRepository } from '../domain/ports';

const db = () => getClient('primary');

const rowOf = (s: EnrollmentSnapshot) => ({
  tenantId: s.tenantId,
  courseId: s.courseId,
  learnerId: s.learnerId,
  status: s.status,
  enrolledAt: s.enrolledAt,
  withdrawnAt: s.withdrawnAt,
});

const toSnapshot = (r: {
  id: string;
  tenantId: string;
  courseId: string;
  learnerId: string;
  status: string;
  enrolledAt: Date;
  withdrawnAt: Date | null;
}): EnrollmentSnapshot => ({ ...r, status: r.status as EnrollmentStatus });

@Injectable()
export class PrismaEnrollmentRepository implements EnrollmentRepository {
  async create(enrollment: Enrollment): Promise<void> {
    const s = enrollment.snapshot();
    await db().$transaction(async (tx) => {
      await tx.enrollment.create({ data: { id: s.id, ...rowOf(s) } });
      for (const ev of enrollment.pullEvents()) {
        await appendToOutbox(tx, ev, {
          aggregateType: 'Enrollment',
          aggregateId: s.id,
          tenantId: s.tenantId,
        });
      }
    });
  }

  async save(enrollment: Enrollment): Promise<void> {
    const s = enrollment.snapshot();
    await db().$transaction(async (tx) => {
      await tx.enrollment.updateMany({ where: { id: s.id, tenantId: s.tenantId }, data: rowOf(s) });
      for (const ev of enrollment.pullEvents()) {
        await appendToOutbox(tx, ev, {
          aggregateType: 'Enrollment',
          aggregateId: s.id,
          tenantId: s.tenantId,
        });
      }
    });
  }

  async findById(tenantId: string, id: string): Promise<Enrollment | null> {
    const r = await db().enrollment.findFirst({ where: { id, tenantId } });
    return r ? Enrollment.rehydrate(toSnapshot(r)) : null;
  }

  async findByLearnerCourse(
    tenantId: string,
    courseId: string,
    learnerId: string,
  ): Promise<Enrollment | null> {
    const r = await db().enrollment.findFirst({ where: { tenantId, courseId, learnerId } });
    return r ? Enrollment.rehydrate(toSnapshot(r)) : null;
  }

  async listByLearner(tenantId: string, learnerId: string): Promise<EnrollmentSnapshot[]> {
    const rows = await db().enrollment.findMany({
      where: { tenantId, learnerId },
      orderBy: { enrolledAt: 'desc' },
    });
    return rows.map(toSnapshot);
  }

  async isActive(tenantId: string, courseId: string, learnerId: string): Promise<boolean> {
    const count = await db().enrollment.count({
      where: { tenantId, courseId, learnerId, status: 'active' },
    });
    return count > 0;
  }
}

@Injectable()
export class PrismaCourseLookup implements CourseLookupPort {
  async isPublished(tenantId: string, courseId: string): Promise<boolean> {
    const count = await db().course.count({
      where: { id: courseId, tenantId, lifecycleState: 'published', deletedAt: null },
    });
    return count > 0;
  }
}
