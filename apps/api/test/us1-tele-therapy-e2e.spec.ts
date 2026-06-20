/**
 * SC-014 + cross-story tele-therapy END-TO-END over a booted Nest app with the REAL
 * wiring (the seeded therapy template, the resolver, the gate, the satisfy surface,
 * the recording consent-notice adapter, the live 009 hash-chained store). Walks the
 * full vertical journey a clinic actually performs:
 *
 *   org create (seeds tele-therapy) → picker lists it → create meeting from it
 *   → required steps INTAKE + CONSENT (+ 031 LOCATION + EMERGENCY_CONTACT) are PENDING → host
 *     satisfies INTAKE + CONSENT → recording start (refused before CONSENT, then) proceeds
 *   → the niche telehealth consent-notice key surfaces (US3)
 *   → the template.selected + required_step_* events land hash-chained, the chain
 *     verifies intact (Article XIV).
 *
 * Also a schema-extensibility assertion: a 2nd vertical (EDUCATION) is created with
 * NO migration (one validated JSON config), proving the no-churn design.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { AuditChainService } from '../src/audit/audit-chain.service.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import { MEDIA_SERVER_PORT } from '../src/media/media-server.port.js';
import {
  RecordingMediaServerAdapter,
  RecordingSessionRealtimeAdapter,
  configureRecordingEgress,
  connectSession,
  mintMediaToken,
} from './media-helpers.js';
import { hostSession } from './lobby-helpers.js';
import { getRecordingState, startRecording } from './recording-helpers.js';
import { createMeeting } from './meetings-helpers.js';

describe('Tele-therapy end-to-end (SC-014)', () => {
  let h: Harness;
  let org: TestOrg;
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
    configureRecordingEgress();
  });

  afterAll(async () => {
    await h.close();
  });

  it('the seeded tele-therapy template is listed by the picker (selectable, ACTIVE)', async () => {
    const res = await api(h, 'GET', `/orgs/${org.orgId}/templates/selectable`, {
      token: org.owner.accessToken,
    });
    expect(res.status).toBe(200);
    const templates = res.body['templates'] as {
      vertical: string;
      status: string;
      requiredSteps: string[];
    }[];
    const therapy = templates.find((t) => t.vertical === 'THERAPY');
    expect(therapy).toBeDefined();
    expect(therapy?.status).toBe('ACTIVE');
    // Feature 031 — the THERAPY template now also mandates LOCATION + EMERGENCY_CONTACT.
    expect([...(therapy?.requiredSteps ?? [])].sort()).toEqual([
      'CONSENT',
      'EMERGENCY_CONTACT',
      'INTAKE',
      'LOCATION',
    ]);
  });

  it('the full therapy session journey: apply → enforce → satisfy → record → niche notice → chain intact', async () => {
    const therapy = await h.prisma.meetingTemplate.findFirstOrThrow({
      where: { organizationId: org.orgId, vertical: 'THERAPY' },
      select: { id: true },
    });

    // 1) Create a meeting from the template (US1 one-action apply).
    const created = await createMeeting(h, org, org.owner.accessToken, {
      type: 'INSTANT',
      title: 'Therapy session',
      durationMinutes: 50,
      timezone: 'Asia/Kolkata',
      templateId: therapy.id,
    });
    await h.prisma.meeting.update({
      where: { id: created.id },
      data: { admissionPolicy: 'OPEN' },
    });

    // 2) The required steps are PENDING (the gate's source of truth).
    const hostToken = await hostSession(h, created);
    await api(h, 'POST', '/lobby/arrivals', { body: { sessionToken: hostToken } });
    const listed = await api(h, 'GET', `/session/${created.id}/required-steps`, {
      token: hostToken,
    });
    expect(listed.status).toBe(200);
    const steps = listed.body['steps'] as { stepType: string; status: string }[];
    expect(steps.every((s) => s.status === 'PENDING')).toBe(true);
    expect(steps.map((s) => s.stepType).sort()).toEqual([
      'CONSENT',
      'EMERGENCY_CONTACT',
      'INTAKE',
      'LOCATION',
    ]);

    // 3) Recording is refused before CONSENT (US2 enforcement).
    await mintMediaToken(h, hostToken);
    await connectSession(h, hostToken, created.id);
    const refused = await startRecording(h, hostToken, created.id);
    expect(refused.status).toBe(409);
    expect(refused.body['code']).toBe('REQUIRED_STEP_NOT_SATISFIED');

    // 4) The host satisfies both required steps.
    for (const stepType of ['INTAKE', 'CONSENT']) {
      const sat = await api(
        h,
        'POST',
        `/session/${created.id}/required-steps/${stepType}/satisfy`,
        { body: { sessionToken: hostToken } },
      );
      expect(sat.status).toBe(200);
      expect(sat.body['status']).toBe('SATISFIED');
    }

    // 5) Recording now proceeds; the niche telehealth consent-notice key surfaces (US3/US4).
    const state = await getRecordingState(h, hostToken, created.id);
    expect(state.body['consentNoticeKey']).toBe('session.recording.consent.telehealth');
    const ok = await startRecording(h, hostToken, created.id);
    expect(ok.status).toBe(200);
    expect(realtime.recordingStates.some((s) => s.delta.recordingActive)).toBe(true);

    // 6) The template + required-step events landed in the SAME hash chain, intact.
    const selected = await h.prisma.auditEvent.findFirst({
      where: { organizationId: org.orgId, action: 'template.selected', targetId: created.id },
    });
    expect(selected).not.toBeNull();
    const result = await h.app.get(AuditChainService).verify(org.orgId);
    expect(result.intact).toBe(true);
  });

  it('schema-extensibility (SC-014/FR-003): a 2nd vertical adds with NO migration (one JSON config)', async () => {
    const res = await api(h, 'POST', `/orgs/${org.orgId}/templates`, {
      token: org.owner.accessToken,
      body: {
        vertical: 'EDUCATION',
        name: 'Seminar',
        config: {
          admissionPolicy: 'OPEN',
          recordingDefault: false,
          layoutMode: 'GRID',
          reminderOffsetsMinutes: [60],
          requiredSteps: ['ATTENDANCE'],
          share: { permissionMode: 'ALL_PARTICIPANTS' },
          chat: { announceMode: 'HOST_AND_ASSISTANT', cannedMessages: [], compliancePrompts: [] },
          recording: {
            recordByDefault: false,
            playbackAudience: ['HOST', 'ADMIN', 'PARTICIPANT'],
            retentionDefaultDays: 180,
            consentNoticeKey: 'session.recording.consent.education',
          },
          filePermissionDefault: 'HOST_AND_ADMIN',
        },
      },
    });
    expect(res.status).toBe(201);
    expect((res.body as { vertical: string }).vertical).toBe('EDUCATION');
    // Both verticals now coexist in the same catalog (no schema change between them).
    const list = await api(h, 'GET', `/orgs/${org.orgId}/templates`, {
      token: org.owner.accessToken,
    });
    const verticals = new Set(
      (list.body['templates'] as { vertical: string }[]).map((t) => t.vertical),
    );
    expect(verticals.has('THERAPY')).toBe(true);
    expect(verticals.has('EDUCATION')).toBe(true);
  });
});
