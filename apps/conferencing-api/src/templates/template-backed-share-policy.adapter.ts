import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/conferencing-db';
import { ResolvedSnapshotConfigSchema } from '@repo/conferencing-domain';

import { PRISMA } from '../database/database.module.js';
import type {
  TemplateSharePolicy,
  TemplateSharePolicyPort,
} from '../media/template-share-policy.port.js';

/**
 * T037 — the REAL TemplateSharePolicyPort (replaces 005's HostOnlySharePolicyAdapter,
 * interface UNCHANGED). Reads Meeting.appliedTemplateConfig via the RAW PrismaClient
 * (the 004/006/008 split — no MeetingsModule import, no cycle), defensively validates
 * the snapshot with the shared Zod schema at the boundary, and returns the template's
 * share slice. No snapshot / no share slice ⇒ the safe default { HOST_ONLY }. Reads
 * the SNAPSHOT (not the live template), so a later template edit cannot retroactively
 * change a meeting's resolved share default (snapshot immutability — SC-002). The
 * host-override path (005) is UNTOUCHED — this adapter only seeds the initial default.
 */
@Injectable()
export class TemplateBackedSharePolicyAdapter implements TemplateSharePolicyPort {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async defaultPolicyFor(meetingId: string): Promise<TemplateSharePolicy> {
    const meeting = await this.prisma.meeting.findUnique({
      where: { id: meetingId },
      select: { appliedTemplateConfig: true },
    });
    const parsed = ResolvedSnapshotConfigSchema.safeParse(meeting?.appliedTemplateConfig);
    if (!parsed.success) {
      return { permissionMode: 'HOST_ONLY' };
    }
    const share = parsed.data.share;
    return {
      permissionMode: share.permissionMode,
      ...(share.preGrants !== undefined ? { preGrants: share.preGrants } : {}),
    };
  }
}
