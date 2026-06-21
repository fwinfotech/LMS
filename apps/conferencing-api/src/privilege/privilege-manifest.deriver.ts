import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/conferencing-db';

import { PRISMA } from '../database/database.module.js';
import type {
  PrivilegeManifestDeriver,
  PrivilegeSpan,
} from '../recording/recording-privilege.registry.js';

/**
 * Feature 030 — the REAL {@link PrivilegeManifestDeriver}. PrivilegeModule registers
 * THIS into the RecordingPrivilegeRegistry at onModuleInit (the 020 erasure-registry
 * precedent), repointing the registry's safe-default (no-exclusion) deriver to one that
 * reads the actual privilege intervals. Org-scoped via the RAW PrismaClient by the
 * recording's organizationId (the manifest serve path runs OUTSIDE any HTTP member
 * request — the 004/008 public-path split).
 *
 * Returns EVERY privileged interval overlapping the recording's captured span:
 *  - an interval marked DURING the session is identified by mediaSessionId (the
 *    recordingId pointer is best-effort — a span opened while a DIFFERENT segment was
 *    active still belongs to the same room's timeline, so we match by mediaSessionId
 *    and let the pure deriver clamp to THIS recording's captured window);
 *  - an OPEN interval (endedAt null) is returned as null so the deriver excludes it
 *    FAIL-CLOSED to the recording's captured end (FR-003).
 */
@Injectable()
export class PrivilegeManifestDeriverImpl implements PrivilegeManifestDeriver {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async privilegedSpansFor(input: {
    organizationId: string;
    recordingId: string;
    mediaSessionId: string;
    captured: { startedAt: Date; stoppedAt: Date | null };
  }): Promise<PrivilegeSpan[]> {
    const intervals = await this.prisma.recordingPrivilegeInterval.findMany({
      where: {
        organizationId: input.organizationId,
        mediaSessionId: input.mediaSessionId,
      },
      select: { startedAt: true, endedAt: true },
    });
    return intervals.map((row) => ({
      startedAt: row.startedAt,
      endedAt: row.endedAt,
    }));
  }
}
