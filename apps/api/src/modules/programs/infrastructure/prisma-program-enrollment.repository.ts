import { Injectable } from '@nestjs/common';
import { getClient, Prisma } from '@repo/database';

import type { ProgramEnrollmentRepositoryPort, ProgramEnrollmentSnapshot } from '../domain/ports';

const db = () => getClient('primary');

const toSnapshot = (r: {
  id: string;
  tenantId: string;
  programId: string;
  learnerId: string;
  status: string;
  enrolledAt: Date;
}): ProgramEnrollmentSnapshot => ({ ...r, status: r.status as 'active' | 'withdrawn' });

/**
 * 051 — Prisma repo for program enrollment. `create` is idempotent on `(tenant, program, learner)`: a
 * P2002 conflict (a concurrent enroll) is swallowed and resolved by re-reading the winning row (INV-5).
 */
@Injectable()
export class PrismaProgramEnrollmentRepository implements ProgramEnrollmentRepositoryPort {
  async findByLearnerProgram(
    tenantId: string,
    programId: string,
    learnerId: string,
  ): Promise<ProgramEnrollmentSnapshot | null> {
    const r = await db().programEnrollment.findFirst({
      where: { tenantId, programId, learnerId },
    });
    return r ? toSnapshot(r) : null;
  }

  async create(input: {
    id: string;
    tenantId: string;
    programId: string;
    learnerId: string;
    enrolledAt: Date;
  }): Promise<ProgramEnrollmentSnapshot> {
    try {
      const r = await db().programEnrollment.create({
        data: {
          id: input.id,
          tenantId: input.tenantId,
          programId: input.programId,
          learnerId: input.learnerId,
          enrolledAt: input.enrolledAt,
        },
      });
      return toSnapshot(r);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const winner = await this.findByLearnerProgram(
          input.tenantId,
          input.programId,
          input.learnerId,
        );
        if (winner) return winner;
      }
      throw e;
    }
  }
}
