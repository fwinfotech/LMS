import { HttpStatus, Inject, Injectable } from '@nestjs/common';
import type { PrismaClient } from '@repo/conferencing-db';
import {
  type MeetingTemplateConfig,
  MeetingTemplateConfigSchema,
  type ResolvedTemplateConfig as SharedResolvedTemplateConfig,
} from '@repo/conferencing-domain';

import { ORG_DEFAULTS_PORT, type OrgDefaultsPort } from '../admin/org-defaults.port.js';
import { AppException } from '../common/app.exception.js';
import { PRISMA } from '../database/database.module.js';
import {
  type MeetingTemplatePort,
  PLAIN_ORG_DEFAULTS,
  type ResolvedTemplateConfig,
} from '../meetings/meeting-template.port.js';
import { MeetingSelectionRegistry } from './meeting-selection.registry.js';

/**
 * T021 — the REAL MeetingTemplatePort (replaces feature 002's NoTemplateAdapter,
 * interface UNCHANGED). A `templateId === null` yields PLAIN_ORG_DEFAULTS verbatim
 * (the no-template path, SC-005). Otherwise it loads the ACTIVE MeetingTemplate of
 * `organizationId` with that id via the RAW PrismaClient scoped by `organizationId`
 * (the 004/006/008 split — no TenantPrismaService, no MeetingsModule import) —
 * not found / different org / ARCHIVED ⇒ 404 TEMPLATE_NOT_FOUND (FR-007). Found ⇒
 * defensively re-validate the config (Article XVII) and return the FULL resolved
 * object: the 5 ResolvedTemplateConfig interface fields PLUS the share / chat /
 * recording / filePermissionDefault slices AND the vertical. 002 reads only the 5
 * fields and SPREADS the whole object into appliedTemplateConfig, so the extra
 * slices + vertical land in the snapshot with NO 002 code change (research R2).
 *
 * The required-step rows + `template.selected` are written by the post-create hook
 * (TemplatesSelectionService, registered on the global PrismaClient) — NOT here,
 * because the resolver runs BEFORE the meeting row exists (no meetingId yet). This
 * keeps meetings.service.ts UNCHANGED (Article XI).
 */
@Injectable()
export class MeetingTemplateResolver implements MeetingTemplatePort {
  constructor(
    @Inject(PRISMA) private readonly prisma: PrismaClient,
    private readonly selection: MeetingSelectionRegistry,
    // Feature 014 — the org-default precedence bottom layer. The no-template branch
    // (and any field a template leaves unset) reads the org row through this port,
    // replacing the hard-coded PLAIN_ORG_DEFAULTS. The MeetingTemplatePort interface
    // is UNCHANGED (an injected base was added, not a new signature).
    @Inject(ORG_DEFAULTS_PORT) private readonly orgDefaults: OrgDefaultsPort,
  ) {}

  async resolve(
    organizationId: string,
    templateId: string | null,
  ): Promise<ResolvedTemplateConfig> {
    if (templateId === null) {
      // The no-template path: a clearly-unassociated meeting inherits the ORG row
      // (or the identical env baseline when no row exists — today's behavior). 002
      // spreads this into appliedTemplateConfig at creation (non-retroactive, FR-006).
      const org = await this.orgDefaults.defaultsFor(organizationId);
      return {
        ...PLAIN_ORG_DEFAULTS,
        admissionPolicy: org.admissionPolicy,
        recordingDefault: org.recordingDefault,
        layoutMode: org.layoutMode,
        reminderOffsetsMinutes: org.reminderOffsetsMinutes,
      };
    }

    const template = await this.prisma.meetingTemplate.findFirst({
      where: { id: templateId, organizationId, status: 'ACTIVE' },
    });
    if (template === null) {
      // not found / different org / ARCHIVED — indistinguishable from nonexistent.
      throw new AppException(
        HttpStatus.NOT_FOUND,
        'TEMPLATE_NOT_FOUND',
        'Template not found or not selectable',
      );
    }

    // Defensive re-validation at the boundary (the config was validated on write;
    // re-validate so a tampered/legacy row can never apply an invalid config).
    const config: MeetingTemplateConfig = MeetingTemplateConfigSchema.parse(template.config);

    // The structural superset (research R2): the 5 frozen interface fields + the
    // slices + the vertical. 002 reads only the 5 fields and spreads the whole
    // object into appliedTemplateConfig, so the extra fields land in the snapshot.
    const resolved: SharedResolvedTemplateConfig = {
      admissionPolicy: config.admissionPolicy,
      recordingDefault: config.recordingDefault,
      layoutMode: config.layoutMode,
      reminderOffsetsMinutes: config.reminderOffsetsMinutes,
      requiredSteps: config.requiredSteps,
      share: config.share,
      chat: config.chat,
      recording: config.recording,
      filePermissionDefault: config.filePermissionDefault,
      vertical: template.vertical,
    };

    // Record the selection so the post-create interceptor can write the required-
    // step rows + emit `template.selected` after the meeting commits (keeps
    // meetings.service.ts unchanged — the meetingId is not available here yet).
    this.selection.record({ organizationId, templateId, resolved });

    // The superset has all 5 frozen fields, so it satisfies the port's narrower
    // ResolvedTemplateConfig (the extra slices ride along into the snapshot).
    return resolved as ResolvedTemplateConfig;
  }
}
