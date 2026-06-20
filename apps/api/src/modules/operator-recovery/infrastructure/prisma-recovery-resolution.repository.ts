import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type {
  RecordResolutionInput,
  RecoveryResolutionRepository,
  RecoveryResolutionRow,
} from '../domain/ports';
import type { RecoverySourceKind, ResolutionKind } from '../domain/recovery';

const db = () => getClient('primary');

interface ResolutionRecord {
  id: string;
  tenantId: string;
  sourceKind: string;
  sourceId: string;
  resolution: string;
  reasonCode: string;
  resolvedBy: string;
  resolvedAt: Date;
}

const toRow = (r: ResolutionRecord): RecoveryResolutionRow => ({
  id: r.id,
  tenantId: r.tenantId,
  sourceKind: r.sourceKind as RecoverySourceKind,
  sourceId: r.sourceId,
  resolution: r.resolution as ResolutionKind,
  reasonCode: r.reasonCode,
  resolvedBy: r.resolvedBy,
  resolvedAt: r.resolvedAt,
});

/** Prisma adapter for terminal resolutions (053, FR-013/015). Retained, never deleted; one per row. */
@Injectable()
export class PrismaRecoveryResolutionRepository implements RecoveryResolutionRepository {
  async record(input: RecordResolutionInput): Promise<RecoveryResolutionRow> {
    // Idempotent: a second resolution of the same parked row keeps the original (first writer wins) so a
    // double-mark never errors and the first attributed decision is retained.
    const row = await db().recoveryResolution.upsert({
      where: {
        tenantId_sourceKind_sourceId: {
          tenantId: input.tenantId,
          sourceKind: input.sourceKind,
          sourceId: input.sourceId,
        },
      },
      create: {
        id: input.id,
        tenantId: input.tenantId,
        sourceKind: input.sourceKind,
        sourceId: input.sourceId,
        resolution: input.resolution,
        reasonCode: input.reasonCode,
        resolvedBy: input.resolvedBy,
        resolvedAt: input.resolvedAt,
      },
      update: {},
    });
    return toRow(row);
  }

  async find(
    tenantId: string,
    sourceKind: RecoverySourceKind,
    sourceId: string,
  ): Promise<RecoveryResolutionRow | null> {
    const row = await db().recoveryResolution.findFirst({
      where: { tenantId, sourceKind, sourceId },
    });
    return row ? toRow(row) : null;
  }

  async resolvedIds(tenantId: string, sourceKind: RecoverySourceKind): Promise<readonly string[]> {
    const rows = await db().recoveryResolution.findMany({
      where: { tenantId, sourceKind },
      select: { sourceId: true },
    });
    return rows.map((r) => r.sourceId);
  }
}
