/**
 * T016 — US1 (SC-001/SC-005, FR-005/FR-006/FR-007/FR-008): the REAL one-action
 * apply + snapshot via the wired MeetingTemplateResolver (replacing 002's
 * NoTemplateAdapter) over a booted Nest app — NO port override, so this exercises
 * the production DI graph and proves the wiring the stub seam tests cannot.
 *
 *  - US1-AS1 (one-action apply): create with the seeded therapy templateId → the
 *    meeting's appliedTemplateConfig carries the FULL resolved config + slices,
 *    requiredSteps = ['INTAKE','CONSENT','LOCATION','EMERGENCY_CONTACT'] (031), admissionPolicy
 *    = WAITING_ROOM, and ONE
 *    MeetingRequiredStep row per declared step (PENDING).
 *  - US1-AS4 (audited): a template.selected event is recorded in addition to 002's
 *    meeting.created.
 *  - US1-AS3 (no-template path): create with NO templateId → plain defaults, no
 *    required-step rows, no template.selected.
 *  - SC-005 / FR-007: org B cannot select org A's template (404).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  api,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';

/** The seed names the tele-therapy template by this i18n key (templates.seed.ts). */
const THERAPY_NAME = 'templates.therapy.name';

async function seededTherapyTemplateId(h: Harness, orgId: string): Promise<string> {
  const row = await h.prisma.meetingTemplate.findFirstOrThrow({
    where: { organizationId: orgId, vertical: 'THERAPY', name: THERAPY_NAME },
    select: { id: true },
  });
  return row.id;
}

describe('US1 — one-action apply + snapshot (real resolver, T016)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('SC-014: org creation seeds the tele-therapy template (THERAPY, ACTIVE)', async () => {
    const row = await h.prisma.meetingTemplate.findFirst({
      where: { organizationId: org.orgId, vertical: 'THERAPY' },
    });
    expect(row).not.toBeNull();
    expect(row?.status).toBe('ACTIVE');
    expect(row?.name).toBe(THERAPY_NAME);
  });

  it('US1-AS1: selecting the template applies the FULL config + records PENDING required steps in one action', async () => {
    const templateId = await seededTherapyTemplateId(h, org.orgId);
    const res = await api(h, 'POST', `/orgs/${org.orgId}/meetings`, {
      token: org.owner.accessToken,
      body: {
        type: 'INSTANT',
        title: 'Therapy from template',
        durationMinutes: 50,
        timezone: 'Asia/Kolkata',
        templateId,
      },
    });
    expect(res.status).toBe(201);
    const meeting = res.body['meeting'] as {
      id: string;
      templateId: string | null;
      admissionPolicy: string;
      recordingDefault: boolean;
      layoutMode: string;
      requiredSteps: string[];
    };
    expect(meeting.templateId).toBe(templateId);
    expect(meeting.admissionPolicy).toBe('WAITING_ROOM');
    expect(meeting.recordingDefault).toBe(false);
    expect(meeting.layoutMode).toBe('SPEAKER');
    // Feature 031 — the THERAPY template now also mandates LOCATION + EMERGENCY_CONTACT.
    expect(meeting.requiredSteps.sort()).toEqual([
      'CONSENT',
      'EMERGENCY_CONTACT',
      'INTAKE',
      'LOCATION',
    ]);

    // The FULL resolved config (the 5 fields + the slices + the vertical) is snapshotted.
    const row = await h.prisma.meeting.findUniqueOrThrow({ where: { id: meeting.id } });
    const config = row.appliedTemplateConfig as Record<string, unknown>;
    expect(config['admissionPolicy']).toBe('WAITING_ROOM');
    expect(config['vertical']).toBe('THERAPY');
    expect((config['recording'] as Record<string, unknown>)['consentNoticeKey']).toBe(
      'session.recording.consent.telehealth',
    );
    const chat = config['chat'] as Record<string, unknown>;
    expect((chat['cannedMessages'] as unknown[]).length).toBeGreaterThan(0);
    expect((chat['compliancePrompts'] as unknown[]).length).toBeGreaterThan(0);
    expect(config['filePermissionDefault']).toBe('PRIVATE');

    // One MeetingRequiredStep row per declared step, all PENDING (the gate source of truth).
    const steps = await h.prisma.meetingRequiredStep.findMany({
      where: { meetingId: meeting.id },
    });
    expect(steps.map((s) => s.stepType).sort()).toEqual([
      'CONSENT',
      'EMERGENCY_CONTACT',
      'INTAKE',
      'LOCATION',
    ]);
    expect(steps.every((s) => s.status === 'PENDING')).toBe(true);
    expect(steps.every((s) => s.organizationId === org.orgId)).toBe(true);
  });

  it('US1-AS4: a template.selected audit event is recorded alongside meeting.created', async () => {
    const templateId = await seededTherapyTemplateId(h, org.orgId);
    const res = await api(h, 'POST', `/orgs/${org.orgId}/meetings`, {
      token: org.owner.accessToken,
      body: {
        type: 'INSTANT',
        title: 'Audited selection',
        durationMinutes: 50,
        timezone: 'Asia/Kolkata',
        templateId,
      },
    });
    const meetingId = (res.body['meeting'] as { id: string }).id;
    const selected = await findAuditEvents(h, {
      action: 'template.selected',
      organizationId: org.orgId,
      targetId: meetingId,
    });
    expect(selected.length).toBe(1);
    const newValue = selected[0]?.newValue as Record<string, unknown>;
    expect(newValue['templateId']).toBe(templateId);
    expect(newValue['vertical']).toBe('THERAPY');
    expect((newValue['requiredSteps'] as string[]).sort()).toEqual([
      'CONSENT',
      'EMERGENCY_CONTACT',
      'INTAKE',
      'LOCATION',
    ]);
    // 002's own meeting.created still fires (the selection is additive).
    const created = await findAuditEvents(h, {
      action: 'meeting.created',
      targetId: meetingId,
    });
    expect(created.length).toBeGreaterThanOrEqual(1);
  });

  it('US1-AS3: a meeting created WITHOUT a template gets plain defaults, no required steps, no template.selected', async () => {
    const res = await api(h, 'POST', `/orgs/${org.orgId}/meetings`, {
      token: org.owner.accessToken,
      body: {
        type: 'INSTANT',
        title: 'No template',
        durationMinutes: 30,
        timezone: 'Asia/Kolkata',
      },
    });
    expect(res.status).toBe(201);
    const meeting = res.body['meeting'] as {
      id: string;
      templateId: string | null;
      admissionPolicy: string;
      requiredSteps: string[];
    };
    expect(meeting.templateId).toBeNull();
    expect(meeting.admissionPolicy).toBe('WAITING_ROOM'); // PLAIN_ORG_DEFAULTS
    expect(meeting.requiredSteps).toEqual([]);

    const steps = await h.prisma.meetingRequiredStep.count({
      where: { meetingId: meeting.id },
    });
    expect(steps).toBe(0);
    const selected = await findAuditEvents(h, {
      action: 'template.selected',
      targetId: meeting.id,
    });
    expect(selected.length).toBe(0);
  });

  it('SC-005/FR-007: org B cannot select org A’s template (404 TEMPLATE_NOT_FOUND)', async () => {
    const templateId = await seededTherapyTemplateId(h, org.orgId);
    const orgB = await createOrgWithOwner(h);
    const res = await api(h, 'POST', `/orgs/${orgB.orgId}/meetings`, {
      token: orgB.owner.accessToken,
      body: {
        type: 'INSTANT',
        title: 'Cross-tenant select',
        durationMinutes: 30,
        timezone: 'Asia/Kolkata',
        templateId, // org A's template id
      },
    });
    expect(res.status).toBe(404);
    expect(res.body['code']).toBe('TEMPLATE_NOT_FOUND');
  });
});
