import { Inject, Injectable } from '@nestjs/common';

import type { StoreKey } from '../../data-rights-completeness/domain/personal-data-stores';
import { DATA_EXPORT_REPOSITORY } from '../consent.tokens';
import type { DataExportRepository, SubjectDataEraser } from '../domain/ports';

/**
 * Erasure must scrub the cleartext PII snapshot that a prior export stored in `data_export_request`
 * (FR-008). Crypto-shredding the key does not cover it because the result is stored as plaintext, so
 * this eraser nulls the result/error of every export the subject produced. The snapshot is `user_profile`
 * -class PII assembled into the export, so it carries that store key.
 */
@Injectable()
export class ExportArtifactEraser implements SubjectDataEraser {
  constructor(@Inject(DATA_EXPORT_REPOSITORY) private readonly exports: DataExportRepository) {}

  storeKey(): StoreKey {
    return 'user_profile';
  }

  async erase(tenantId: string, subjectId: string): Promise<void> {
    await this.exports.scrubForSubject(tenantId, subjectId);
  }
}

/**
 * The consent ledger is append-only and preserved by design (Art. II/VI): a subject's consent decisions
 * are part of the tamper-evident compliance trail and are NOT deleted on erasure. The personal data the
 * ledger references is rendered unrecoverable by the destroyed crypto-shred key and resolved to a
 * pseudonym on read. This eraser exists so the `consent_ledger` manifest store has a registered eraser
 * (FR-002/014, completeness gate) while performing no destructive write to the append-only ledger.
 */
@Injectable()
export class ConsentLedgerEraser implements SubjectDataEraser {
  storeKey(): StoreKey {
    return 'consent_ledger';
  }

  async erase(): Promise<void> {
    // Intentionally a no-op: the append-only ledger is preserved; its PII is crypto-shredded and the
    // subject is resolved to a pseudonym on read (037, FR-008/009). Deleting here would break Art. II/IX.
  }
}
