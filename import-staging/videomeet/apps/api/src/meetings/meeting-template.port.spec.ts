/**
 * T015 — the 002 MeetingTemplatePort DROP-IN unit contract (CRITICAL PATH, SC-005,
 * FR-009/FR-013). The REAL MeetingTemplateResolver (replacing NoTemplateAdapter)
 * proven against the FROZEN MeetingTemplatePort interface with a fake PrismaClient
 * (no HTTP/DB): the null path returns PLAIN_ORG_DEFAULTS verbatim; a found ACTIVE
 * template resolves to the structural superset (the 5 interface fields + the slices
 * + the vertical); a missing / different-org / ARCHIVED row surfaces 404
 * TEMPLATE_NOT_FOUND; and the resolve(orgId, templateId) shape is unchanged.
 */
import { describe, expect, it } from 'vitest';
import type { PrismaClient } from '@repo/database';
import { buildMeetingTemplateConfigSchema } from '@repo/shared';
import { AppException } from '../common/app.exception.js';
import {
  PLAIN_ORG_DEFAULTS,
  type MeetingTemplatePort,
} from './meeting-template.port.js';
import { MeetingTemplateResolver } from '../templates/meeting-template.resolver.js';
import { MeetingSelectionRegistry } from '../templates/meeting-selection.registry.js';
import type { OrgDefaultsPort } from '../admin/org-defaults.port.js';

/**
 * Feature 014 — the resolver's base now reads the OrgDefaultsPort (the org-default
 * precedence bottom layer). A fake port returning the env-baseline values keeps the
 * no-template path identical to PLAIN_ORG_DEFAULTS (today's behavior; the
 * MeetingTemplatePort interface — resolve(orgId, templateId) — is UNCHANGED).
 */
const baselineOrgDefaults: OrgDefaultsPort = {
  defaultsFor: async () => ({
    admissionPolicy: 'WAITING_ROOM',
    recordingDefault: false,
    layoutMode: 'DEFAULT',
    chatEnabled: true,
    screenSharePolicy: 'HOST_ONLY',
    reminderOffsetsMinutes: null,
  }),
};

const THERAPY_CONFIG = buildMeetingTemplateConfigSchema('THERAPY').parse({
  admissionPolicy: 'WAITING_ROOM',
  recordingDefault: false,
  layoutMode: 'SPEAKER',
  reminderOffsetsMinutes: [1440, 60],
  requiredSteps: ['INTAKE', 'CONSENT'],
  share: { permissionMode: 'HOST_ONLY' },
  chat: { announceMode: 'HOST_ONLY', cannedMessages: [], compliancePrompts: [] },
  recording: {
    recordByDefault: false,
    playbackAudience: ['HOST', 'ADMIN'],
    retentionDefaultDays: null,
    consentNoticeKey: 'session.recording.consent.telehealth',
  },
  filePermissionDefault: 'PRIVATE',
});

/** A fake prisma whose meetingTemplate.findFirst returns the configured row (or null). */
function fakePrisma(row: unknown): PrismaClient {
  return {
    meetingTemplate: {
      findFirst: async () => row,
    },
  } as unknown as PrismaClient;
}

function resolverWith(row: unknown): MeetingTemplateResolver {
  return new MeetingTemplateResolver(
    fakePrisma(row),
    new MeetingSelectionRegistry(),
    baselineOrgDefaults,
  );
}

describe('MeetingTemplateResolver — the 002 drop-in (T015, SC-005)', () => {
  it('the interface is unchanged: resolve(organizationId, templateId) is the only method', () => {
    const resolver: MeetingTemplatePort = resolverWith(null);
    expect(typeof resolver.resolve).toBe('function');
    expect(resolver.resolve.length).toBe(2);
  });

  it('the null path returns PLAIN_ORG_DEFAULTS verbatim (the no-template path)', async () => {
    const resolved = await resolverWith(null).resolve('org-1', null);
    expect(resolved).toEqual(PLAIN_ORG_DEFAULTS);
  });

  it('a found ACTIVE template resolves to the superset (the 5 fields + slices + vertical)', async () => {
    const row = {
      id: 't1',
      organizationId: 'org-1',
      vertical: 'THERAPY',
      status: 'ACTIVE',
      config: THERAPY_CONFIG,
    };
    const resolved = await resolverWith(row).resolve('org-1', 't1');
    expect(resolved.admissionPolicy).toBe('WAITING_ROOM');
    expect(resolved.recordingDefault).toBe(false);
    expect(resolved.layoutMode).toBe('SPEAKER');
    expect(resolved.reminderOffsetsMinutes).toEqual([60, 1440]);
    expect(resolved.requiredSteps.sort()).toEqual(['CONSENT', 'INTAKE']);
    // The superset slices ride along for the snapshot (002 spreads the whole object).
    const withSlices = resolved as unknown as Record<string, unknown>;
    expect(withSlices['vertical']).toBe('THERAPY');
    expect((withSlices['recording'] as Record<string, unknown>)['consentNoticeKey']).toBe(
      'session.recording.consent.telehealth',
    );
    expect(withSlices['share']).toBeDefined();
    expect(withSlices['chat']).toBeDefined();
    expect(withSlices['filePermissionDefault']).toBe('PRIVATE');
  });

  it('a missing / different-org / ARCHIVED row (findFirst → null) surfaces 404 TEMPLATE_NOT_FOUND', async () => {
    // The resolver's where clause already filters {id, organizationId, status: ACTIVE},
    // so a non-matching row arrives as null — the not-found outcome.
    await expect(resolverWith(null).resolve('org-1', 'nonexistent')).rejects.toMatchObject({
      code: 'TEMPLATE_NOT_FOUND',
    });
    await expect(resolverWith(null).resolve('org-1', 'foreign')).rejects.toBeInstanceOf(
      AppException,
    );
  });

  it('records the selection on the registry so the post-create hook can write the rows', async () => {
    const registry = new MeetingSelectionRegistry();
    const row = {
      id: 't1',
      organizationId: 'org-1',
      vertical: 'THERAPY',
      status: 'ACTIVE',
      config: THERAPY_CONFIG,
    };
    const resolver = new MeetingTemplateResolver(
      fakePrisma(row),
      registry,
      baselineOrgDefaults,
    );
    await resolver.resolve('org-1', 't1');
    const pending = registry.take();
    expect(pending?.templateId).toBe('t1');
    expect(pending?.organizationId).toBe('org-1');
    expect(pending?.resolved.vertical).toBe('THERAPY');
  });
});
