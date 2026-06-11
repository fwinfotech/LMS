import { createHash, randomInt } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/database';
import type { PrismaLike } from '../audit/audit-events.repository.js';
import { PRISMA } from '../database/database.module.js';

/**
 * T073 — single-use recovery codes (FR-030, research R4): 10 codes per
 * enrollment, 10 chars from the Crockford base32 alphabet (50 bits entropy),
 * displayed exactly once, stored SHA-256-hashed, consumed atomically,
 * regeneration invalidates all priors.
 */
export const RECOVERY_CODE_COUNT = 10;
const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function hashCode(raw: string): string {
  return createHash('sha256').update(raw.toUpperCase(), 'utf8').digest('hex');
}

function generateRawCode(): string {
  let code = '';
  for (let i = 0; i < 10; i += 1) {
    code += CROCKFORD[randomInt(CROCKFORD.length)];
    if (i === 4) code += '-';
  }
  return code;
}

@Injectable()
export class RecoveryCodesService {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  /**
   * Deletes all prior codes and inserts 10 fresh ones in the caller's
   * transaction. Returns the raw codes — shown exactly once (FR-030).
   */
  async issue(accountId: string, tx?: PrismaLike): Promise<string[]> {
    const client = tx ?? this.prisma;
    const rawCodes = Array.from(
      { length: RECOVERY_CODE_COUNT },
      generateRawCode,
    );
    await client.mfaRecoveryCode.deleteMany({ where: { accountId } });
    await client.mfaRecoveryCode.createMany({
      data: rawCodes.map((raw) => ({ accountId, codeHash: hashCode(raw) })),
    });
    return rawCodes;
  }

  /**
   * Atomically consumes one unused code. Returns true when the code existed
   * unused and is now permanently consumed; a second use returns false.
   */
  async consume(accountId: string, rawCode: string): Promise<boolean> {
    const result = await this.prisma.mfaRecoveryCode.updateMany({
      where: { accountId, codeHash: hashCode(rawCode), usedAt: null },
      data: { usedAt: new Date() },
    });
    return result.count === 1;
  }

  /** Removes every code (MFA reset / disable). */
  async purge(accountId: string, tx?: PrismaLike): Promise<void> {
    const client = tx ?? this.prisma;
    await client.mfaRecoveryCode.deleteMany({ where: { accountId } });
  }
}
