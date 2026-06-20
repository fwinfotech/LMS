import { randomUUID } from 'node:crypto';

import { createTestClient, hasTestDb, resetDatabase } from '@repo/database/testing';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';

import type { Principal } from '../auth/application/policy.service';
import { PERSONAL_DATA_STORES } from '../data-rights-completeness/domain/personal-data-stores';
import { makeService } from './application/test-harness';
import {
  JoinWindowClosedError,
  RecordingConsentRequiredError,
  SessionForbiddenError,
} from './domain/errors';
import { LiveSessionsPiiAdapter } from './infrastructure/live-sessions-pii.adapter';
import { PrismaLiveSessionRepository } from './infrastructure/prisma-live-session.repository';

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL;

const TENANT = 'tenant-1';
const HOST = 'host-1';
const LEARNER = 'learner-1';
const OUTSIDER = 'learner-2';
const COURSE = 'course-1';

const host = (): Principal => ({ accountId: HOST, tenantId: TENANT, role: 'instructor' });
const learner = (id = LEARNER): Principal => ({ accountId: id, tenantId: TENANT, role: 'learner' });

const START = '2026-07-01T10:00:00.000Z';
const NOW_OPEN = '2026-07-01T09:55:00.000Z';

const scheduleOpen = async (recording: 'off' | 'optional' = 'off') => {
  const h = makeService({ ownerId: HOST, enrolled: new Set([LEARNER]), nowIso: NOW_OPEN });
  if (recording === 'optional')
    await h.repo.upsertSettings(TENANT, { recordingPolicy: 'optional' });
  const view = await h.service.schedule(host(), COURSE, {
    title: 'Live',
    startAt: new Date(START),
    expectedDurationMinutes: 60,
    recordingEnabled: recording === 'optional',
  });
  return { ...h, sessionId: view.id };
};

describe('043 live-class-sessions safety invariants (Art. IV/V/VI/VII/XV)', () => {
  it('JOIN-LINK-ENROLLED-ONLY: a join coordinate is handed out only to an enrolled learner (+ host)', async () => {
    const { service, sessionId } = await scheduleOpen();
    // enrolled → joinUrl
    await expect(service.getJoinCoordinate(learner(), sessionId)).resolves.toMatchObject({
      joinUrl: expect.any(String),
    });
    // unenrolled → 403 (never a link)
    await expect(service.getJoinCoordinate(learner(OUTSIDER), sessionId)).rejects.toBeInstanceOf(
      SessionForbiddenError,
    );
    // host → distinct host coordinate, never the learner join url field
    const hostCoord = await service.getJoinCoordinate(host(), sessionId);
    expect(hostCoord.hostUrl).toBeDefined();
    expect(hostCoord.joinUrl).toBeUndefined();
  });

  it('JOIN-LINK-ENROLLED-ONLY: an out-of-window enrolled learner is refused (window closed)', async () => {
    const h = makeService({
      ownerId: HOST,
      enrolled: new Set([LEARNER]),
      nowIso: '2026-07-01T06:00:00.000Z',
    });
    const view = await h.service.schedule(host(), COURSE, {
      title: 'Live',
      startAt: new Date(START),
      expectedDurationMinutes: 60,
    });
    await expect(h.service.getJoinCoordinate(learner(), view.id)).rejects.toBeInstanceOf(
      JoinWindowClosedError,
    );
  });

  it('HOST-COORDINATE-NEVER-LEAKS: a learner SessionView never carries hostUrl/provisioning', async () => {
    const { service, sessionId } = await scheduleOpen();
    const view = await service.getSession(learner(), sessionId);
    expect('hostUrl' in view).toBe(false);
    expect('provisioning' in view).toBe(false);
  });

  it('NO-RECORDING-WITHOUT-CONSENT: an enrolled learner without recording consent is refused (fail-closed)', async () => {
    const { service, sessionId, repo } = await scheduleOpen('optional');
    await repo.createRecording({
      id: 'r1',
      tenantId: TENANT,
      sessionId,
      providerAssetId: 'a1',
      playbackUrl: 'https://play/a1',
      availableAt: new Date(START),
    });
    // consent absent → refused
    await expect(service.getRecording(learner(), sessionId)).rejects.toBeInstanceOf(
      RecordingConsentRequiredError,
    );
  });

  it('NO-RECORDING-WITHOUT-CONSENT: with consent granted, the recording becomes accessible', async () => {
    const { service, sessionId, repo, consent } = await scheduleOpen('optional');
    await repo.createRecording({
      id: 'r1',
      tenantId: TENANT,
      sessionId,
      providerAssetId: 'a1',
      playbackUrl: 'https://play/a1',
      availableAt: new Date(START),
    });
    consent.granted.add(LEARNER);
    await expect(service.getRecording(learner(), sessionId)).resolves.toEqual({
      available: true,
      playbackUrl: 'https://play/a1',
    });
  });

  it('NO-RECORDING-WITHOUT-CONSENT: a minor without the required consent fails closed (RecordingConsentRequired)', async () => {
    // The RecordingConsentAdapter resolves a minor WITHOUT guardian consent (or unknown age) to false —
    // the protective default. The fake consent port mirrors "no consent recorded" → denied. An ENROLLED
    // minor (so the refusal is consent, not enrollment) without consent is refused fail-closed.
    const MINOR = 'minor-1';
    const h = makeService({ ownerId: HOST, enrolled: new Set([LEARNER, MINOR]), nowIso: NOW_OPEN });
    await h.repo.upsertSettings(TENANT, { recordingPolicy: 'optional' });
    const view = await h.service.schedule(host(), COURSE, {
      title: 'Live',
      startAt: new Date(START),
      expectedDurationMinutes: 60,
      recordingEnabled: true,
    });
    await h.repo.createRecording({
      id: 'r1',
      tenantId: TENANT,
      sessionId: view.id,
      providerAssetId: 'a1',
      playbackUrl: 'https://play/a1',
      availableAt: new Date(START),
    });
    // No consent added for the minor → fail-closed refusal with the consent-specific error.
    await expect(h.service.getRecording(learner(MINOR), view.id)).rejects.toBeInstanceOf(
      RecordingConsentRequiredError,
    );
  });

  it('NO-RECORDING-CAPTURE-WITHOUT-CONSENT: a learner WITHOUT recording consent cannot obtain a join coordinate to a recording-enabled session (fail closed, FIX 1)', async () => {
    // An ENROLLED learner (so refusal is consent, not enrollment) without recording consent must NOT be
    // admitted to a recorded room — the capture-side gate refuses the join with the consent-specific error.
    const { service, sessionId } = await scheduleOpen('optional');
    await expect(service.getJoinCoordinate(learner(), sessionId)).rejects.toBeInstanceOf(
      RecordingConsentRequiredError,
    );
  });

  it('NO-RECORDING-CAPTURE-WITHOUT-CONSENT: a MINOR-equivalent (no guardian recording consent) is fail-closed at join', async () => {
    // The consent port returns false for any participant absent an explicit grant — exactly the
    // protective default the RecordingConsentAdapter resolves for a minor without guardian consent.
    const MINOR = 'minor-1';
    const h = makeService({ ownerId: HOST, enrolled: new Set([MINOR]), nowIso: NOW_OPEN });
    await h.repo.upsertSettings(TENANT, { recordingPolicy: 'optional' });
    const view = await h.service.schedule(host(), COURSE, {
      title: 'Live',
      startAt: new Date(START),
      expectedDurationMinutes: 60,
      recordingEnabled: true,
    });
    await expect(h.service.getJoinCoordinate(learner(MINOR), view.id)).rejects.toBeInstanceOf(
      RecordingConsentRequiredError,
    );
  });

  it('NO-RECORDING-CAPTURE-WITHOUT-CONSENT: an enrolled learner WITH consent joins, and the coordinate carries the in-session recording notice', async () => {
    const { service, sessionId, consent } = await scheduleOpen('optional');
    consent.granted.add(LEARNER);
    const coord = await service.getJoinCoordinate(learner(), sessionId);
    expect(coord.joinUrl).toBeDefined();
    expect(coord.recordingNotice).toBe(true); // FR-008 mandated in-session notice
  });

  it('NO-RECORDING-CAPTURE-WITHOUT-CONSENT: a non-recording session needs no recording consent to join and carries no notice', async () => {
    const { service, sessionId } = await scheduleOpen('off'); // recordingEnabled=false
    const coord = await service.getJoinCoordinate(learner(), sessionId);
    expect(coord.joinUrl).toBeDefined();
    expect(coord.recordingNotice).toBeUndefined();
  });

  it('ATTENDANCE-IDEMPOTENT: replaying the same provider signal yields exactly one attendance record', async () => {
    const { service, repo, sessionId } = await scheduleOpen();
    const pmId = repo.sessions.get(sessionId)!.providerMeetingId!;
    // import here to avoid pulling crypto into the fast pure tests
    const { signPayload } = await import('../integrations/domain/signature');
    const { liveSignalCanonicalBody } = await import('./domain/signal-message');
    const data = { providerMeetingId: pmId, participantId: 'p1', at: START };
    const body = JSON.stringify(data);
    const ts = Math.floor(new Date(NOW_OPEN).getTime() / 1000);
    const call = (externalId: string) =>
      service.receiveSignal({
        source: 'hosted',
        externalId,
        eventType: 'participant_joined',
        timestamp: ts,
        body,
        // FIX 4: sign the CANONICAL message (source.externalId.eventType.body), matching verification.
        signature: signPayload(
          'dev-live-provider-secret',
          ts,
          liveSignalCanonicalBody({
            source: 'hosted',
            externalId,
            eventType: 'participant_joined',
            rawBody: body,
          }),
        ),
        data,
      });
    await call('same-id');
    await call('same-id'); // replay
    expect(repo.attendance.filter((a) => a.participantId === 'p1')).toHaveLength(1);
  });

  it('manifest registers the live_classes store (037 completeness)', () => {
    const adapter = new LiveSessionsPiiAdapter();
    expect(adapter.storeKey()).toBe('live_classes');
    expect(PERSONAL_DATA_STORES.some((s) => s.key === 'live_classes')).toBe(true);
  });
});

describe.skipIf(!hasTestDb)('043 live-class-sessions DB invariants (Art. IV/VI)', () => {
  const db = createTestClient();
  const repo = new PrismaLiveSessionRepository();
  const pii = new LiveSessionsPiiAdapter();

  beforeEach(async () => {
    await resetDatabase(db);
  });
  afterAll(async () => {
    await db.$disconnect();
  });

  const seedSession = async (tenantId: string): Promise<string> => {
    const id = randomUUID();
    await repo.createWithEvent(
      {
        id,
        tenantId,
        courseId: randomUUID(),
        hostId: randomUUID(),
        title: 'S',
        description: null,
        startAt: new Date(START),
        expectedDurationMinutes: 60,
        recordingEnabled: false,
        provider: 'hosted',
        provisioning: 'ready',
        providerMeetingId: `pm-${id}`,
        joinUrl: 'https://join',
        hostUrl: 'https://host',
      },
      {
        name: 'LiveSessionScheduled',
        tenantId,
        aggregateId: id,
        occurredAt: new Date(START),
        payload: { sessionId: id },
      },
    );
    return id;
  };

  it('TENANT-ISOLATION: a foreign-tenant read of a session/attendance returns nothing', async () => {
    const tenantA = randomUUID();
    const tenantB = randomUUID();
    const sessionId = await seedSession(tenantA);
    const learnerId = randomUUID();
    await repo.recordJoin({
      id: randomUUID(),
      tenantId: tenantA,
      sessionId,
      participantId: learnerId,
      joinedAt: new Date(START),
    });

    expect(await repo.findById(tenantA, sessionId)).not.toBeNull();
    expect(await repo.findById(tenantB, sessionId)).toBeNull(); // cross-tenant → nothing
    expect(await repo.myAttendance(tenantB, sessionId, learnerId)).toBeNull();
    expect(await repo.attendanceRoll(tenantB, sessionId)).toHaveLength(0);
  });

  it('ATTENDANCE-IDEMPOTENT: a duplicate (tenant,session,participant) join stays one row (DB unique)', async () => {
    const tenantId = randomUUID();
    const sessionId = await seedSession(tenantId);
    const learnerId = randomUUID();
    await repo.recordJoin({
      id: randomUUID(),
      tenantId,
      sessionId,
      participantId: learnerId,
      joinedAt: new Date(START),
    });
    await repo.recordJoin({
      id: randomUUID(),
      tenantId,
      sessionId,
      participantId: learnerId,
      joinedAt: new Date(START),
    });
    expect(await repo.attendanceRoll(tenantId, sessionId)).toHaveLength(1);
  });

  it('ATTENDANCE-RECORDING-ERASABLE: a learner attendance row is scrubbed on erasure', async () => {
    const tenantId = randomUUID();
    const sessionId = await seedSession(tenantId);
    const learnerId = randomUUID();
    await repo.recordJoin({
      id: randomUUID(),
      tenantId,
      sessionId,
      participantId: learnerId,
      joinedAt: new Date(START),
    });
    expect(await repo.myAttendance(tenantId, sessionId, learnerId)).not.toBeNull();

    await pii.erase(tenantId, learnerId);
    expect(await repo.myAttendance(tenantId, sessionId, learnerId)).toBeNull(); // erased
    // the session itself is retained (org artifact, no subject free-text)
    expect(await repo.findById(tenantId, sessionId)).not.toBeNull();
  });

  it('PROVIDER-SIGNAL-AT-MOST-ONCE: a duplicate (source, externalId) insert is a no-op (DB unique)', async () => {
    const first = await repo.insertSignal({
      id: randomUUID(),
      tenantId: null,
      source: 'hosted',
      externalId: 'x',
      eventType: 'participant_joined',
    });
    const second = await repo.insertSignal({
      id: randomUUID(),
      tenantId: null,
      source: 'hosted',
      externalId: 'x',
      eventType: 'participant_joined',
    });
    expect(first).toBe(true);
    expect(second).toBe(false);
  });
});
