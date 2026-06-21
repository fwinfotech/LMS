import { Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/conferencing-db';
import { Prisma } from '@repo/conferencing-db';
import {
  buildMeetingTemplateConfigSchema,
  correlationId,
  type MeetingTemplateConfigInput,
} from '@repo/conferencing-domain';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { TemplateEvents } from '../audit/template-events.js';
import { PRISMA } from '../database/database.module.js';

/** The seeded tele-therapy template name key (i18n-resolvable label, FR-022). */
export const TELE_THERAPY_TEMPLATE_NAME = 'templates.therapy.name';

/**
 * The exact tele-therapy config (quickstart §2 / data-model.md §4). The
 * canned/compliance/consent-notice values are i18n KEYS, never literals (FR-022):
 * waiting-room on, intake + consent required, recording OFF by default (consent
 * gates it), private files, the [1440, 60] reminder offsets, the telehealth
 * consent-notice key, the therapy canned messages + the "confirm consent" prompt.
 */
export const TELE_THERAPY_CONFIG: MeetingTemplateConfigInput = {
  admissionPolicy: 'WAITING_ROOM',
  recordingDefault: false,
  layoutMode: 'SPEAKER',
  reminderOffsetsMinutes: [1440, 60],
  // Feature 031 — the THERAPY template now also mandates the patient's physical LOCATION +
  // an EMERGENCY_CONTACT (telemedicine duty-of-care). Both materialize PENDING and gate a
  // participant mintToken until captured (the host is never gated).
  requiredSteps: ['INTAKE', 'CONSENT', 'LOCATION', 'EMERGENCY_CONTACT'],
  share: { permissionMode: 'HOST_ONLY' },
  chat: {
    announceMode: 'HOST_ONLY',
    cannedMessages: [
      {
        id: 'welcome',
        labelKey: 'templates.therapy.canned.welcome.label',
        bodyKey: 'templates.therapy.canned.welcome.body',
        scope: 'ROOM',
      },
      {
        id: 'wrap-up',
        labelKey: 'templates.therapy.canned.wrapup.label',
        bodyKey: 'templates.therapy.canned.wrapup.body',
        scope: 'ROOM',
      },
    ],
    compliancePrompts: [
      {
        id: 'confirm-consent',
        labelKey: 'templates.therapy.compliance.consent.label',
        bodyKey: 'templates.therapy.compliance.consent.body',
        scope: 'ROOM',
      },
    ],
  },
  recording: {
    recordByDefault: false,
    playbackAudience: ['HOST', 'ADMIN'],
    retentionDefaultDays: null,
    consentNoticeKey: 'session.recording.consent.telehealth',
  },
  filePermissionDefault: 'PRIVATE',
};

/**
 * T020 — the idempotent tele-therapy seed. ensureSeeded(orgId, accountId) upserts
 * (on @@unique([organizationId, vertical, name])) ONE ACTIVE THERAPY template with
 * the validated config; re-running is a no-op (the unique key). Emits
 * `template.created` only on first insert (Article XII / R7). The config is
 * validated by the vertical-aware schema before write so the seed can never store
 * an invalid template.
 */
@Injectable()
export class TemplatesSeedService {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly audit: AuditRecorder,
  ) {}

  async ensureSeeded(orgId: string, createdByAccountId: string): Promise<void> {
    const config = buildMeetingTemplateConfigSchema('THERAPY').parse(TELE_THERAPY_CONFIG);

    const existing = await this.prisma.meetingTemplate.findUnique({
      where: {
        organizationId_vertical_name: {
          organizationId: orgId,
          vertical: 'THERAPY',
          name: TELE_THERAPY_TEMPLATE_NAME,
        },
      },
      select: { id: true },
    });
    if (existing !== null) return; // already seeded — idempotent no-op.

    const corr = correlationId();
    const created = await this.prisma.meetingTemplate.create({
      data: {
        organizationId: orgId,
        vertical: 'THERAPY',
        name: TELE_THERAPY_TEMPLATE_NAME,
        description: 'templates.therapy.description',
        status: 'ACTIVE',
        config: config as unknown as Prisma.InputJsonValue,
        createdByAccountId,
      },
    });

    await this.audit.record(
      TemplateEvents.created({
        organizationId: orgId,
        actor: { actorType: 'ACCOUNT', actorAccountId: createdByAccountId },
        templateId: created.id,
        vertical: 'THERAPY',
        name: TELE_THERAPY_TEMPLATE_NAME,
        correlationId: corr,
      }),
    );
  }
}
