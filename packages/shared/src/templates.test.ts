/**
 * T010 — config-schema unit coverage (the pure validator behind SC-009/FR-002).
 * Asserts MeetingTemplateConfigSchema ACCEPTS a well-formed therapy config (the
 * T020 seed shape) and REJECTS each malformed case with a field-path error.
 */
import { describe, expect, it } from 'vitest';
import {
  buildMeetingTemplateConfigSchema,
  MeetingTemplateConfigSchema,
  type MeetingTemplateConfigInput,
} from './templates.js';

/** A well-formed tele-therapy config (mirrors the T020 seed). */
function therapyConfig(): MeetingTemplateConfigInput {
  return {
    admissionPolicy: 'WAITING_ROOM',
    recordingDefault: false,
    layoutMode: 'SPEAKER',
    reminderOffsetsMinutes: [1440, 60],
    requiredSteps: ['INTAKE', 'CONSENT'],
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
}

describe('MeetingTemplateConfigSchema — accept (SC-009)', () => {
  it('accepts a well-formed therapy config', () => {
    const result = MeetingTemplateConfigSchema.safeParse(therapyConfig());
    expect(result.success).toBe(true);
  });

  it('sorts + dedupes reminder offsets via transform', () => {
    const cfg = therapyConfig();
    cfg.reminderOffsetsMinutes = [60, 1440, 60, 10];
    const result = MeetingTemplateConfigSchema.parse(cfg);
    expect(result.reminderOffsetsMinutes).toEqual([10, 60, 1440]);
  });

  it('dedupes required steps via transform', () => {
    const cfg = therapyConfig();
    cfg.requiredSteps = ['INTAKE', 'CONSENT', 'INTAKE'];
    const result = MeetingTemplateConfigSchema.parse(cfg);
    expect(result.requiredSteps).toEqual(['INTAKE', 'CONSENT']);
  });
});

describe('MeetingTemplateConfigSchema — reject malformed (FR-002)', () => {
  it('rejects an unknown admission policy', () => {
    const cfg = therapyConfig();
    (cfg as Record<string, unknown>).admissionPolicy = 'WHENEVER';
    const result = MeetingTemplateConfigSchema.safeParse(cfg);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues.some((i) => i.path.includes('admissionPolicy'))).toBe(true);
    }
  });

  it('rejects an unknown layout mode', () => {
    const cfg = therapyConfig();
    (cfg as Record<string, unknown>).layoutMode = 'MOSAIC';
    expect(MeetingTemplateConfigSchema.safeParse(cfg).success).toBe(false);
  });

  it('rejects an unrecognized required-step type', () => {
    const cfg = therapyConfig();
    (cfg.requiredSteps as string[]) = ['INTAKE', 'PAYMENT'];
    expect(MeetingTemplateConfigSchema.safeParse(cfg).success).toBe(false);
  });

  it('rejects a negative reminder offset', () => {
    const cfg = therapyConfig();
    cfg.reminderOffsetsMinutes = [1440, -5];
    expect(MeetingTemplateConfigSchema.safeParse(cfg).success).toBe(false);
  });

  it('rejects an unknown role in share.preGrants', () => {
    const cfg = therapyConfig();
    cfg.share = { permissionMode: 'EXPLICIT_GRANT', preGrants: ['SUPERUSER'] };
    const result = MeetingTemplateConfigSchema.safeParse(cfg);
    expect(result.success).toBe(false);
  });

  it('rejects an unknown role in recording.playbackAudience', () => {
    const cfg = therapyConfig();
    cfg.recording.playbackAudience = ['HOST', 'EVERYBODY'];
    expect(MeetingTemplateConfigSchema.safeParse(cfg).success).toBe(false);
  });

  it('rejects a raw literal where a canned-message i18n key is required (FR-022)', () => {
    const cfg = therapyConfig();
    cfg.chat.cannedMessages[0]!.bodyKey = 'Welcome to your session!';
    const result = MeetingTemplateConfigSchema.safeParse(cfg);
    expect(result.success).toBe(false);
  });

  it('rejects a raw literal where the consent-notice i18n key is required', () => {
    const cfg = therapyConfig();
    (cfg.recording as Record<string, unknown>).consentNoticeKey =
      'This session is being recorded.';
    expect(MeetingTemplateConfigSchema.safeParse(cfg).success).toBe(false);
  });

  it('rejects an unknown extra field (no passthrough — whitelist discipline)', () => {
    const cfg = therapyConfig() as Record<string, unknown>;
    cfg.sneaky = true;
    expect(MeetingTemplateConfigSchema.safeParse(cfg).success).toBe(false);
  });
});

describe('buildMeetingTemplateConfigSchema — vertical-aware contradictory posture (FR-002)', () => {
  it('rejects recordByDefault:true without CONSENT for THERAPY', () => {
    const cfg = therapyConfig();
    cfg.recording.recordByDefault = true;
    cfg.requiredSteps = ['INTAKE']; // no CONSENT
    const result = buildMeetingTemplateConfigSchema('THERAPY').safeParse(cfg);
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(
        result.error.issues.some((i) => i.path.includes('recordByDefault')),
      ).toBe(true);
    }
  });

  it('accepts recordByDefault:true WITH CONSENT for THERAPY', () => {
    const cfg = therapyConfig();
    cfg.recording.recordByDefault = true;
    cfg.requiredSteps = ['INTAKE', 'CONSENT'];
    expect(buildMeetingTemplateConfigSchema('THERAPY').safeParse(cfg).success).toBe(true);
  });

  it('rejects OPEN admission for THERAPY (waiting-room-mandating)', () => {
    const cfg = therapyConfig();
    cfg.admissionPolicy = 'OPEN';
    const result = buildMeetingTemplateConfigSchema('THERAPY').safeParse(cfg);
    expect(result.success).toBe(false);
  });

  it('accepts OPEN admission for EDUCATION (not waiting-room-mandating)', () => {
    const cfg = therapyConfig();
    cfg.admissionPolicy = 'OPEN';
    expect(buildMeetingTemplateConfigSchema('EDUCATION').safeParse(cfg).success).toBe(true);
  });
});
