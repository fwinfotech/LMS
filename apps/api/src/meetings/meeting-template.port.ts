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
 * Default binding: no template catalog exists yet (feature 011). Returns plain
 * org defaults for any templateId so a no-template meeting is unassociated.
 */
@Injectable()
export class NoTemplateAdapter implements MeetingTemplatePort {
  async resolve(): Promise<ResolvedTemplateConfig> {
    return { ...PLAIN_ORG_DEFAULTS };
  }
}
