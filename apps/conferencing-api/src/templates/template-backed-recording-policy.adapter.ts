import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/conferencing-db';
import { ResolvedSnapshotConfigSchema } from '@repo/conferencing-domain';

import { PRISMA } from '../database/database.module.js';
import type {
  RecordingTemplatePolicy,
  RecordingTemplatePolicyPort,
} from '../recording/recording-template-policy.port.js';

/**
 * T039 — the REAL RecordingTemplatePolicyPort (replaces 008's
 * DefaultRecordingTemplatePolicyAdapter, interface UNCHANGED). Reads
 * Meeting.appliedTemplateConfig via the RAW PrismaClient, validates with Zod, and
 * returns the template's recording slice + the vertical from the snapshot (for 008's
 * per-vertical retention default). No snapshot / no recording slice ⇒ the generic
 * safe default. NO model reshape — the niche delta is the consentNoticeKey (i18n
 * only); even recordByDefault:true leaves 008's indicator + consent flow intact
 * (008 still surfaces + records). Reads the SNAPSHOT so a later edit cannot
 * retroactively change the result (snapshot immutability — SC-002).
 */
@Injectable()
export class TemplateBackedRecordingPolicyAdapter implements RecordingTemplatePolicyPort {
  constructor(@Inject(PRISMA) private readonly prisma: PrismaClient) {}

  async policyFor(meetingId: string): Promise<RecordingTemplatePolicy> {
    const meeting = await this.prisma.meeting.findUnique({
      where: { id: meetingId },
      select: { appliedTemplateConfig: true, templateId: true },
    });
    const parsed = ResolvedSnapshotConfigSchema.safeParse(meeting?.appliedTemplateConfig);
    if (!parsed.success) {
      return {
        recordByDefault: false,
        playbackAudience: ['HOST', 'ADMIN'],
        retentionDefaultDays: null,
        consentNoticeKey: 'session.recording.consent.generic',
        vertical: null,
      };
    }
    const recording = parsed.data.recording;
    // The vertical rides the snapshot via the resolver's superset; read it defensively.
    const vertical = readVertical(meeting?.appliedTemplateConfig);
    return {
      recordByDefault: recording.recordByDefault,
      playbackAudience: recording.playbackAudience,
      retentionDefaultDays: recording.retentionDefaultDays,
      consentNoticeKey: recording.consentNoticeKey,
      vertical,
    };
  }
}

/** The resolver writes `vertical` into the snapshot superset; read it without trusting shape. */
function readVertical(snapshot: unknown): string | null {
  if (snapshot === null || typeof snapshot !== 'object') return null;
  const value = (snapshot as Record<string, unknown>)['vertical'];
  return typeof value === 'string' ? value : null;
}
