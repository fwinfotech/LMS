import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type { GuardianConsentReaderPort, LatestGuardianConsent } from '../domain/ports';

const db = () => getClient('primary');

/**
 * Reads the latest 009 `consent_record` entry for (subject, purpose) WITH its evidence + the purpose's
 * validity window, so the resolver can verify the guardian-grant assurance + expiry (D6). Read-only over
 * the existing ledger — no parallel store.
 */
@Injectable()
export class PrismaGuardianConsentReaderAdapter implements GuardianConsentReaderPort {
  async latestWithEvidence(
    tenantId: string,
    subjectId: string,
    purpose: string,
  ): Promise<LatestGuardianConsent | null> {
    const r = await db().consentRecord.findFirst({
      where: { tenantId, subjectId, purpose },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    if (!r) return null;
    const p = await db().consentPurpose.findUnique({
      where: { tenantId_key: { tenantId, key: purpose } },
      select: { validityDays: true },
    });
    return {
      granted: r.granted,
      createdAt: r.createdAt,
      validityDays: p?.validityDays ?? null,
      evidence: (r.evidence ?? {}) as Readonly<Record<string, unknown>>,
    };
  }
}
