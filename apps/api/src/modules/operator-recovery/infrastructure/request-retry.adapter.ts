import { Injectable } from '@nestjs/common';

import { ErasureExecutor } from '../../consent/application/erasure-executor.service';
import { ExportFulfiller } from '../../consent/application/export-fulfiller.service';
import type { RequestRetryPort } from '../domain/ports';

/**
 * Request-retry adapter (053, FR-009). Resumes a set-aside export/erasure request by invoking the
 * already-idempotent 037 executors INLINE. `ExportFulfiller.fulfill` / `ErasureExecutor.execute`
 * short-circuit when the request is already `completed` and (for erasure) honor an active legal hold, so a
 * retry — including a double retry — completes the request exactly once with no second copy and no partial
 * re-erase (SC-004). This is the same resume path the worker subscriber drives off the request event.
 */
@Injectable()
export class RequestRetryAdapter implements RequestRetryPort {
  constructor(
    private readonly exportFulfiller: ExportFulfiller,
    private readonly erasureExecutor: ErasureExecutor,
  ) {}

  async retry(tenantId: string, kind: 'export' | 'erasure', requestId: string): Promise<void> {
    if (kind === 'export') {
      await this.exportFulfiller.fulfill(tenantId, requestId);
    } else {
      await this.erasureExecutor.execute(tenantId, requestId);
    }
  }
}
