/**
 * T016 — US1 CRITICAL PATH (a) (SC-001/SC-003, FR-002/FR-003/FR-006): the precedence +
 * inheritance + non-retroactivity proof through the REAL meeting-creation path (002/011,
 * the OrgDefaultsPort now feeding 011's resolver). A no-template meeting INHERITS the org
 * row; a template default OVERRIDES it; a later org change is NOT retroactive; the
 * MeetingTemplatePort interface is UNCHANGED.
 */
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { createMeeting } from './meetings-helpers.js';
import { putMeetingDefaults } from './admin-helpers.js';
import { MeetingTemplateResolver } from '../src/templates/meeting-template.resolver.js';

const BASE_DEFAULTS = {
  admissionPolicy: 'WAITING_ROOM',
  recordingDefault: false,
  layoutMode: 'DEFAULT',
  chatEnabled: true,
  screenSharePolicy: 'HOST_ONLY',
  reminderOffsetsMinutes: [],
};

describe('US1 — org-default precedence + inheritance (T016, CRITICAL PATH a)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('US1-AS2 (inherit): a no-template meeting inherits the saved org defaults', async () => {
    await putMeetingDefaults(h, org.orgId, org.owner.accessToken, {
      ...BASE_DEFAULTS,
      admissionPolicy: 'WAITING_ROOM',
      recordingDefault: false,
    });
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'SCHEDULED',
      title: 'No template',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      startsAt: new Date(Date.now() + 3_600_000).toISOString(),
    });
    const row = await h.prisma.meeting.findFirstOrThrow({ where: { id: meeting.id } });
    expect(row.admissionPolicy).toBe('WAITING_ROOM'); // from the org row, not PLAIN_ORG_DEFAULTS
    expect(row.recordingDefault).toBe(false);
  });

  it('US1-AS2 (live org row): a distinct org value flows to the NEXT no-template meeting', async () => {
    await putMeetingDefaults(h, org.orgId, org.owner.accessToken, {
      ...BASE_DEFAULTS,
      admissionPolicy: 'OPEN',
      recordingDefault: true,
    });
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'SCHEDULED',
      title: 'Reflects the new org value',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      startsAt: new Date(Date.now() + 3_600_000).toISOString(),
    });
    const row = await h.prisma.meeting.findFirstOrThrow({ where: { id: meeting.id } });
    expect(row.admissionPolicy).toBe('OPEN');
    expect(row.recordingDefault).toBe(true);
  });

  it('US1 SC-003 (non-retroactive): changing the org defaults does NOT mutate an existing meeting', async () => {
    await putMeetingDefaults(h, org.orgId, org.owner.accessToken, {
      ...BASE_DEFAULTS,
      admissionPolicy: 'WAITING_ROOM',
    });
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'SCHEDULED',
      title: 'Snapshotted',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      startsAt: new Date(Date.now() + 3_600_000).toISOString(),
    });
    const before = await h.prisma.meeting.findFirstOrThrow({ where: { id: meeting.id } });
    expect(before.admissionPolicy).toBe('WAITING_ROOM');

    // Change the org defaults AFTER creation.
    await putMeetingDefaults(h, org.orgId, org.owner.accessToken, {
      ...BASE_DEFAULTS,
      admissionPolicy: 'OPEN',
    });
    const after = await h.prisma.meeting.findFirstOrThrow({ where: { id: meeting.id } });
    expect(after.admissionPolicy).toBe('WAITING_ROOM'); // unchanged — the baseline at creation
  });

  it('US1-AS3 (template wins): a template default overrides the org default', async () => {
    // Org default = OPEN.
    await putMeetingDefaults(h, org.orgId, org.owner.accessToken, {
      ...BASE_DEFAULTS,
      admissionPolicy: 'OPEN',
    });
    // Seed an ACTIVE template whose admissionPolicy differs (WAITING_ROOM).
    const template = await h.prisma.meetingTemplate.create({
      data: {
        organizationId: org.orgId,
        name: `tmpl-${randomUUID().slice(0, 8)}`,
        vertical: 'THERAPY',
        status: 'ACTIVE',
        createdByAccountId: org.owner.accountId,
        config: {
          admissionPolicy: 'WAITING_ROOM',
          recordingDefault: false,
          layoutMode: 'SPEAKER',
          reminderOffsetsMinutes: [1440, 60],
          requiredSteps: [],
          share: { permissionMode: 'HOST_ONLY' },
          chat: { announceMode: 'HOST_ONLY', cannedMessages: [], compliancePrompts: [] },
          recording: {
            recordByDefault: false,
            playbackAudience: ['HOST', 'ADMIN'],
            retentionDefaultDays: null,
            consentNoticeKey: 'session.recording.consent.telehealth',
          },
          filePermissionDefault: 'PRIVATE',
        },
      },
    });
    const meeting = await createMeeting(h, org, org.owner.accessToken, {
      type: 'SCHEDULED',
      title: 'From template',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
      startsAt: new Date(Date.now() + 3_600_000).toISOString(),
      templateId: template.id,
    });
    const row = await h.prisma.meeting.findFirstOrThrow({ where: { id: meeting.id } });
    expect(row.admissionPolicy).toBe('WAITING_ROOM'); // the TEMPLATE value, over the org OPEN default
  });

  it('the MeetingTemplatePort interface is unchanged: resolve(orgId, templateId) — length 2', async () => {
    const resolver = await h.app.resolve(MeetingTemplateResolver);
    expect(typeof resolver.resolve).toBe('function');
    expect(resolver.resolve.length).toBe(2); // an injected base was added, not a new signature
  });
});
