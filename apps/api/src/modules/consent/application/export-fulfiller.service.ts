import { Inject, Injectable } from '@nestjs/common';
import type { Clock } from '@repo/shared-kernel';

import { CLOCK } from '../../../common/tokens';
import { DATA_EXPORT_REPOSITORY, SUBJECT_DATA_PROVIDERS } from '../consent.tokens';
import type { DataExportRepository, SubjectDataProvider } from '../domain/ports';

/** Job-side: assemble every contributed slice of a subject's data into one copy (FR-007). Idempotent. */
@Injectable()
export class ExportFulfiller {
  constructor(
    @Inject(DATA_EXPORT_REPOSITORY) private readonly exports: DataExportRepository,
    @Inject(SUBJECT_DATA_PROVIDERS) private readonly providers: readonly SubjectDataProvider[],
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  async fulfill(tenantId: string, requestId: string): Promise<void> {
    const req = await this.exports.findById(tenantId, requestId);
    if (!req || req.status === 'completed') return;
    try {
      const parts = await Promise.all(
        this.providers.map((p) => p.collect(tenantId, req.subjectId)),
      );
      const sources: Record<string, unknown> = {};
      for (const part of parts) sources[part.source] = part.data;
      await this.exports.complete(
        tenantId,
        requestId,
        { subjectId: req.subjectId, generatedAt: this.clock.now().toISOString(), sources },
        this.clock.now(),
      );
    } catch (e) {
      await this.exports.fail(
        tenantId,
        requestId,
        e instanceof Error ? e.message : String(e),
        this.clock.now(),
      );
      throw e;
    }
  }
}
