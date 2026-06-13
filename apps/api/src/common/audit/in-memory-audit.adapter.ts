import { Injectable, Logger } from '@nestjs/common';
import type { AuditRecord, AuditRecordPort } from '@repo/shared-kernel';

/**
 * Establishes the audit-write contract (Art. II). 025 replaces this with the append-only,
 * hash-chained persistence adapter; until then records are kept in-memory + logged.
 */
@Injectable()
export class InMemoryAuditAdapter implements AuditRecordPort {
  private readonly logger = new Logger('Audit');
  private readonly records: AuditRecord[] = [];

  async record(record: AuditRecord): Promise<void> {
    this.records.push(record);
    this.logger.log({ audit: record }, `audit:${record.action}`);
    return Promise.resolve();
  }

  /** Test/inspection helper. */
  all(): readonly AuditRecord[] {
    return this.records;
  }
}
