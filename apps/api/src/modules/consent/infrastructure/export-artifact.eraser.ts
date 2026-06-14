import { Inject, Injectable } from '@nestjs/common';

import { DATA_EXPORT_REPOSITORY } from '../consent.tokens';
import type { DataExportRepository, SubjectDataEraser } from '../domain/ports';

/**
 * Erasure must scrub the cleartext PII snapshot that a prior export stored in `data_export_request`
 * (FR-008). Crypto-shredding the key does not cover it because the result is stored as plaintext, so
 * this eraser nulls the result/error of every export the subject produced.
 */
@Injectable()
export class ExportArtifactEraser implements SubjectDataEraser {
  constructor(@Inject(DATA_EXPORT_REPOSITORY) private readonly exports: DataExportRepository) {}

  async erase(tenantId: string, subjectId: string): Promise<void> {
    await this.exports.scrubForSubject(tenantId, subjectId);
  }
}
