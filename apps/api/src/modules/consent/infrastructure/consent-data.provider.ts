import { Inject, Injectable } from '@nestjs/common';

import type { StoreKey } from '../../data-rights-completeness/domain/personal-data-stores';
import { CONSENT_LEDGER } from '../consent.tokens';
import type { ConsentLedgerPort, SubjectData, SubjectDataProvider } from '../domain/ports';

/** Contributes the subject's consent history to their export (the ledger itself is never erased). */
@Injectable()
export class ConsentDataProvider implements SubjectDataProvider {
  constructor(@Inject(CONSENT_LEDGER) private readonly ledger: ConsentLedgerPort) {}

  storeKey(): StoreKey {
    return 'consent_ledger';
  }

  async collect(tenantId: string, subjectId: string): Promise<SubjectData> {
    const entries = await this.ledger.listForSubject(tenantId, subjectId);
    return {
      source: 'consent',
      data: entries.map((e) => ({
        purpose: e.purpose,
        granted: e.granted,
        basis: e.basis,
        wordingVersion: e.wordingVersion,
        recordedAt: e.createdAt.toISOString(),
      })),
    };
  }
}
