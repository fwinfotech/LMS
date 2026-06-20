import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type {
  CreateGuardianChallengeInput,
  GuardianChallengeRepository,
  GuardianChallengeRow,
} from '../domain/ports';

const db = () => getClient('primary');

/** Tenant-scoped persistence for the single-use guardian challenge; token stored hashed only (Art. V). */
@Injectable()
export class PrismaGuardianChallengeRepository implements GuardianChallengeRepository {
  async create(input: CreateGuardianChallengeInput): Promise<void> {
    await db().guardianVerificationChallenge.create({
      data: {
        id: input.id,
        tenantId: input.tenantId,
        guardianAccountId: input.guardianAccountId,
        minorAccountId: input.minorAccountId,
        purpose: input.purpose,
        assuranceLevel: input.assuranceLevel,
        tokenHash: input.tokenHash,
        expiresAt: input.expiresAt,
      },
    });
  }

  async findOpenByToken(
    tenantId: string,
    guardianAccountId: string,
    minorAccountId: string,
    purpose: string | null,
    tokenHash: string,
    now: Date,
  ): Promise<GuardianChallengeRow | null> {
    const r = await db().guardianVerificationChallenge.findFirst({
      where: {
        tenantId,
        guardianAccountId,
        minorAccountId,
        purpose,
        tokenHash,
        usedAt: null,
        expiresAt: { gt: now },
      },
      orderBy: { createdAt: 'desc' },
    });
    return r
      ? {
          id: r.id,
          tenantId: r.tenantId,
          guardianAccountId: r.guardianAccountId,
          minorAccountId: r.minorAccountId,
          purpose: r.purpose,
          assuranceLevel: r.assuranceLevel,
        }
      : null;
  }

  async markUsed(tenantId: string, id: string, now: Date): Promise<void> {
    await db().guardianVerificationChallenge.updateMany({
      where: { tenantId, id, usedAt: null },
      data: { usedAt: now },
    });
  }
}
