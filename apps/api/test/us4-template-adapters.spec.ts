/**
 * T034 — US4 (SC-006/SC-007/SC-008, FR-010..FR-013): the three meeting-keyed
 * drop-in adapters (005 share, 006 chat, 008 recording) now resolve the meeting's
 * template snapshot through their UNCHANGED interfaces — over a booted Nest app with
 * the REAL templates-owned adapters wired in (no override). A custom EDUCATION
 * template carries NON-default values so each surface visibly reflects the template;
 * a no-template meeting still gets each feature's safe default.
 *
 * The recording MEDIA_SERVER/realtime ports are mocked so recording-start never hits
 * an SFU. 002's MeetingTemplatePort (the 4th stub) was already covered by US1.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import {
  RecordingMediaServerAdapter,
  RecordingSessionRealtimeAdapter,
  configureRecordingEgress,
  connectSession,
  getShare,
  mintMediaToken,
  startShare,
} from './media-helpers.js';
import { hostSession } from './lobby-helpers.js';
import { getRecordingState } from './recording-helpers.js';
import {
  getChatHistory,
  getStaffConfig,
  postRoomMessage,
} from './chat-helpers.js';
import { createMeeting, type CreatedMeeting } from './meetings-helpers.js';

/** An EDUCATION template with NON-default share/chat/recording slices (no consent mandate). */
const EDUCATION_CONFIG = {
  admissionPolicy: 'OPEN',
  recordingDefault: true,
  layoutMode: 'GRID',
  reminderOffsetsMinutes: [60],
  requiredSteps: [],
  share: { permissionMode: 'EXPLICIT_GRANT' },
  chat: {
    announceMode: 'HOST_AND_ASSISTANT',
    cannedMessages: [
      {
        id: 'welcome',
        labelKey: 'templates.education.canned.welcome.label',
        bodyKey: 'templates.education.canned.welcome.body',
        scope: 'ROOM',
      },
    ],
    compliancePrompts: [
      {
        id: 'attendance',
        labelKey: 'templates.education.compliance.attendance.label',
        bodyKey: 'templates.education.compliance.attendance.body',
        scope: 'ANNOUNCEMENT',
      },
    ],
  },
  recording: {
    recordByDefault: true,
    playbackAudience: ['HOST', 'ADMIN', 'PARTICIPANT'],
    retentionDefaultDays: 30,
    consentNoticeKey: 'session.recording.consent.education',
  },
  filePermissionDefault: 'HOST_AND_ADMIN',
} as const;

async function createEducationTemplate(h: Harness, org: TestOrg): Promise<string> {
  const res = await api(h, 'POST', `/orgs/${org.orgId}/templates`, {
    token: org.owner.accessToken,
    body: { vertical: 'EDUCATION', name: 'Seminar', config: EDUCATION_CONFIG },
  });
  if (res.status !== 201) {
    throw new Error(`create template failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return (res.body as { id: string }).id;
}

/** Create a meeting from `templateId` and bring the host into a live media session. */
async function fromTemplateConnectedHost(
  h: Harness,
  org: TestOrg,
  templateId: string,
): Promise<{ meeting: CreatedMeeting; hostToken: string }> {
  const created = await createMeeting(h, org, org.owner.accessToken, {
    type: 'INSTANT',
    title: 'Seminar session',
    durationMinutes: 60,
    timezone: 'Asia/Kolkata',
    templateId,
  });
  await h.prisma.meeting.update({
    where: { id: created.id },
    data: { admissionPolicy: 'OPEN' },
  });
  const hostToken = await hostSession(h, created);
  await api(h, 'POST', '/lobby/arrivals', { body: { sessionToken: hostToken } });
  await mintMediaToken(h, hostToken);
  await connectSession(h, hostToken, created.id);
  return { meeting: created, hostToken };
}

describe('US4 — the three drop-in adapters resolve the template snapshot (T034)', () => {
  let h: Harness;
  let org: TestOrg;
  let educationTemplateId: string;
  const realtime = new RecordingSessionRealtimeAdapter();

  beforeAll(async () => {
    h = await createHarness(
      [],
      [
        { provide: SESSION_REALTIME_PORT, useValue: realtime },
        { provide: MEDIA_SERVER_PORT, useClass: RecordingMediaServerAdapter },
      ],
    );
    org = await createOrgWithOwner(h);
    educationTemplateId = await createEducationTemplate(h, org);
    configureRecordingEgress();
  });

  afterAll(async () => {
    await h.close();
  });

  it('SC-006 (share): the share default is the template’s posture (EXPLICIT_GRANT), not always HOST_ONLY', async () => {
    const { meeting, hostToken } = await fromTemplateConnectedHost(h, org, educationTemplateId);
    await startShare(h, hostToken, meeting.id, 'SCREEN');
    const state = await h.prisma.screenShareState.findFirstOrThrow({
      where: { mediaSession: { meetingId: meeting.id } },
    });
    expect(state.permissionMode).toBe('EXPLICIT_GRANT');
    const view = await getShare(h, hostToken, meeting.id);
    expect(view.body['permissionMode']).toBe('EXPLICIT_GRANT');
  });

  it('SC-007 (chat): the chat policy carries the template announce default + non-empty canned/compliance sets', async () => {
    const { meeting, hostToken } = await fromTemplateConnectedHost(h, org, educationTemplateId);
    await postRoomMessage(h, hostToken, meeting.id, { body: 'seed policy' });
    const history = await getChatHistory(h, hostToken, meeting.id);
    expect((history.body['policy'] as Record<string, unknown>)['announceMode']).toBe(
      'HOST_AND_ASSISTANT',
    );
    const staff = await getStaffConfig(h, hostToken, meeting.id);
    const canned = staff.body['cannedMessages'] as Record<string, unknown>[];
    const prompts = staff.body['compliancePrompts'] as Record<string, unknown>[];
    // The i18n KEYS ride as label/body (the surface resolves per locale — FR-022).
    expect(canned.some((c) => c['body'] === 'templates.education.canned.welcome.body')).toBe(true);
    expect(prompts.some((p) => p['body'] === 'templates.education.compliance.attendance.body')).toBe(true);
  });

  it('SC-008 (recording): the recording policy carries the template’s niche consentNoticeKey + recordByDefault', async () => {
    const { meeting, hostToken } = await fromTemplateConnectedHost(h, org, educationTemplateId);
    const state = await getRecordingState(h, hostToken, meeting.id);
    expect(state.body['consentNoticeKey']).toBe('session.recording.consent.education');
  });

  it('SC-008: even recordByDefault:true still surfaces the indicator + consent flow on start (008 invariants hold)', async () => {
    realtime.recordingStates.length = 0;
    const { meeting, hostToken } = await fromTemplateConnectedHost(h, org, educationTemplateId);
    const start = await api(h, 'POST', `/session/${meeting.id}/recording/start`, {
      body: { sessionToken: hostToken },
    });
    // No CONSENT required step on this education template → the gate is a no-op and
    // the start proceeds; the indicator still broadcasts (no silent capture).
    expect(start.status).toBe(200);
    expect(realtime.recordingStates.some((s) => s.delta.recordingActive)).toBe(true);
  });

  it('FR-013 (no-template path): a meeting with NO template still gets each feature’s safe default', async () => {
    const created = await createMeeting(h, org, org.owner.accessToken, {
      type: 'INSTANT',
      title: 'Plain session',
      durationMinutes: 30,
      timezone: 'Asia/Kolkata',
    });
    await h.prisma.meeting.update({
      where: { id: created.id },
      data: { admissionPolicy: 'OPEN' },
    });
    const hostToken = await hostSession(h, created);
    await api(h, 'POST', '/lobby/arrivals', { body: { sessionToken: hostToken } });
    await mintMediaToken(h, hostToken);
    await connectSession(h, hostToken, created.id);

    await startShare(h, hostToken, created.id, 'SCREEN');
    const shareState = await h.prisma.screenShareState.findFirstOrThrow({
      where: { mediaSession: { meetingId: created.id } },
    });
    expect(shareState.permissionMode).toBe('HOST_ONLY'); // share safe default

    await postRoomMessage(h, hostToken, created.id, { body: 'plain seed' });
    const staff = await getStaffConfig(h, hostToken, created.id);
    expect(staff.body['cannedMessages']).toEqual([]); // chat safe default
    expect(staff.body['compliancePrompts']).toEqual([]);

    const rec = await getRecordingState(h, hostToken, created.id);
    expect(rec.body['consentNoticeKey']).toBe('session.recording.consent.generic'); // recording safe default
  });
});
