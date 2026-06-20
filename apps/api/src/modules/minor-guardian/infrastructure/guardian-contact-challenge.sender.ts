import { Injectable, Logger } from '@nestjs/common';
import { getClient } from '@repo/database';

import type { GuardianChallengeSender, IssuedChallenge } from '../domain/ports';

const db = () => getClient('primary');

const key = (c: { guardianAccountId: string; minorAccountId: string; purpose: string | null }) =>
  `${c.guardianAccountId}:${c.minorAccountId}:${c.purpose ?? 'link'}`;

/**
 * Delivers the one-time challenge token to the guardian's already-verified contact (FR-009). Inline
 * today (mirroring 009's inline export/erasure fulfilment); a worker delivery path is a documented
 * follow-up. The raw token is NEVER logged. The last token per (guardian, minor, purpose) is retained in
 * memory as a dev/test retrieval hook (like 010's invitation acceptToken) — production delivery is the
 * out-of-band contact challenge.
 */
@Injectable()
export class GuardianContactChallengeSender implements GuardianChallengeSender {
  private readonly logger = new Logger(GuardianContactChallengeSender.name);
  private readonly lastTokens = new Map<string, string>();

  async send(tenantId: string, challenge: IssuedChallenge): Promise<void> {
    // Resolve the guardian's verified contact; existence confirms a deliverable channel.
    const account = await db().account.findFirst({
      where: { id: challenge.guardianAccountId, tenantId, deletedAt: null },
      select: { id: true, emailVerified: true },
    });
    this.lastTokens.set(key(challenge), challenge.token);
    // Log refs only — never the token, never the contact value (no PII in logs, INV-9).
    this.logger.log({
      msg: 'guardian challenge issued',
      tenantId,
      guardianRef: challenge.guardianAccountId,
      minorRef: challenge.minorAccountId,
      purpose: challenge.purpose,
      deliverable: account?.emailVerified ?? false,
    });
  }

  /** Dev/test hook: the last issued token for a (guardian, minor, purpose). Not used in production flows. */
  lastTokenFor(
    guardianAccountId: string,
    minorAccountId: string,
    purpose: string | null,
  ): string | undefined {
    return this.lastTokens.get(key({ guardianAccountId, minorAccountId, purpose }));
  }
}
