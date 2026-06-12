import { Injectable } from '@nestjs/common';

/**
 * T019 — vertical-template seam (R10/C8 — feature 011 owns the catalog +
 * required-step enforcement). The resolved config is snapshotted onto the
 * meeting at creation (FR-030) so a later template edit never rewrites
 * history; required steps are RECORDED, never enforced/skipped here (FR-031).
 */
export interface ResolvedTemplateConfig {
  admissionPolicy: string;
  recordingDefault: boolean;
  layoutMode: string;
  /** Reminder offsets the template prescribes, or null = use org/env default. */
  reminderOffsetsMinutes: number[] | null;
  /** Template-declared required steps (e.g. consent) — recorded on the meeting. */
  requiredSteps: string[];
}

export interface MeetingTemplatePort {
  /**
   * Resolve a template's concrete config for an org. `templateId === null`
   * yields the org's plain defaults (a clearly unassociated meeting).
   */
  resolve(
    organizationId: string,
    templateId: string | null,
  ): Promise<ResolvedTemplateConfig>;
}

export const MEETING_TEMPLATE_PORT = Symbol('MEETING_TEMPLATE_PORT');

/** Org plain defaults — handed to feature 003/004/008 verbatim. */
export const PLAIN_ORG_DEFAULTS: ResolvedTemplateConfig = {
  admissionPolicy: 'WAITING_ROOM',
  recordingDefault: false,
  layoutMode: 'DEFAULT',
  reminderOffsetsMinutes: null,
  requiredSteps: [],
};

/**
 * Replaced by feature 011's `MeetingTemplateResolver` (the MEETING_TEMPLATE_PORT
 * binding is repointed in MeetingsModule without changing this interface); retained
 * as the documented safe default — the resolver returns these same PLAIN_ORG_DEFAULTS
 * for the no-template (`templateId === null`) path. Returns plain org defaults for any
 * templateId so a no-template meeting is unassociated.
 */
@Injectable()
export class NoTemplateAdapter implements MeetingTemplatePort {
  async resolve(): Promise<ResolvedTemplateConfig> {
    return { ...PLAIN_ORG_DEFAULTS };
  }
}
