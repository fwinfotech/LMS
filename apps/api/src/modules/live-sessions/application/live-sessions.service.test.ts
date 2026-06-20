import { describe, expect, it } from 'vitest';

import type { Principal } from '../../auth/application/policy.service';
import {
  JoinWindowClosedError,
  RecordingConsentRequiredError,
  RecordingNotPermittedError,
  SessionForbiddenError,
} from '../domain/errors';
import { InvalidSessionStateError } from '../domain/errors';
import { makeService } from './test-harness';

const TENANT = 'tenant-1';
const HOST = 'host-1';
const LEARNER = 'learner-1';
const OUTSIDER = 'learner-2';
const COURSE = 'course-1';

const host = (): Principal => ({ accountId: HOST, tenantId: TENANT, role: 'instructor' });
const learner = (id = LEARNER): Principal => ({ accountId: id, tenantId: TENANT, role: 'learner' });

const START = '2026-07-01T10:00:00.000Z';
const startDate = new Date(START);

// A clock inside the open window (start − 5m) so a freshly-scheduled session is joinable.
const NOW_OPEN = '2026-07-01T09:55:00.000Z';
const NOW_BEFORE = '2026-07-01T08:00:00.000Z';

describe('043 LiveSessionsService — schedule', () => {
  it('schedules with the provider up, writes the outbox event + reminders per enrolled learner', async () => {
    const { service, repo } = makeService({
      ownerId: HOST,
      enrolled: new Set([LEARNER]),
      nowIso: NOW_BEFORE,
    });
    repo.rosters.set(COURSE, [LEARNER, OUTSIDER]);
    const view = await service.schedule(host(), COURSE, {
      title: 'Algebra live',
      startAt: startDate,
      expectedDurationMinutes: 60,
    });
    expect(view.state).toBe('scheduled');
    expect(view.provisioning).toBe('ready');
    expect(view.hostUrl).toBeDefined(); // host view carries the host coordinate
    expect(repo.events.map((e) => e.name)).toContain('LiveSessionScheduled');
    // one reminder per enrolled learner (the roster), fireAt = start − 15m
    expect(repo.reminders).toHaveLength(2);
    expect(repo.reminders[0]!.fireAt.toISOString()).toBe('2026-07-01T09:45:00.000Z');
  });

  it('degrades to pending_provider (still succeeds) when the provider is down', async () => {
    const { service, repo } = makeService({
      ownerId: HOST,
      nowIso: NOW_BEFORE,
      providerFail: true,
    });
    const view = await service.schedule(host(), COURSE, {
      title: 'X',
      startAt: startDate,
      expectedDurationMinutes: 30,
    });
    expect(view.provisioning).toBe('pending_provider');
    expect(view.hostUrl).toBeUndefined();
    expect(repo.events.map((e) => e.name)).toContain('LiveSessionScheduled');
  });

  it('refuses a non-instructor (SessionForbiddenError)', async () => {
    const { service } = makeService({ ownerId: 'someone-else', nowIso: NOW_BEFORE });
    await expect(
      service.schedule(host(), COURSE, {
        title: 'X',
        startAt: startDate,
        expectedDurationMinutes: 30,
      }),
    ).rejects.toBeInstanceOf(SessionForbiddenError);
  });

  it('refuses recording opt-in when org policy is off (RecordingNotPermittedError, INV-7)', async () => {
    const { service } = makeService({ ownerId: HOST, nowIso: NOW_BEFORE });
    await expect(
      service.schedule(host(), COURSE, {
        title: 'X',
        startAt: startDate,
        expectedDurationMinutes: 30,
        recordingEnabled: true,
      }),
    ).rejects.toBeInstanceOf(RecordingNotPermittedError);
  });

  it('does not write a past-dated reminder', async () => {
    const { service, repo } = makeService({
      ownerId: HOST,
      nowIso: NOW_OPEN, // already inside the window → fireAt is in the past
    });
    repo.rosters.set(COURSE, [LEARNER]);
    await service.schedule(host(), COURSE, {
      title: 'X',
      startAt: startDate,
      expectedDurationMinutes: 30,
    });
    expect(repo.reminders).toHaveLength(0);
  });
});

describe('043 LiveSessionsService — join (enrollment + window gated, INV-2/INV-3)', () => {
  const schedule = async () => {
    const h = makeService({ ownerId: HOST, enrolled: new Set([LEARNER]), nowIso: NOW_OPEN });
    const view = await h.service.schedule(host(), COURSE, {
      title: 'X',
      startAt: startDate,
      expectedDurationMinutes: 60,
    });
    return { ...h, sessionId: view.id };
  };

  it('an enrolled learner gets the joinUrl when the window is open', async () => {
    const { service, sessionId } = await schedule();
    const coord = await service.getJoinCoordinate(learner(), sessionId);
    expect(coord.joinUrl).toBeDefined();
    expect(coord.hostUrl).toBeUndefined();
  });

  it('a NON-enrolled learner is refused (403, INV-2)', async () => {
    const { service, sessionId } = await schedule();
    await expect(service.getJoinCoordinate(learner(OUTSIDER), sessionId)).rejects.toBeInstanceOf(
      SessionForbiddenError,
    );
  });

  it('the host gets the hostUrl, distinct from the join coordinate', async () => {
    const { service, sessionId } = await schedule();
    const coord = await service.getJoinCoordinate(host(), sessionId);
    expect(coord.hostUrl).toBeDefined();
    expect(coord.joinUrl).toBeUndefined();
  });

  it('a learner view NEVER carries the host coordinate (INV-3)', async () => {
    const { service, sessionId } = await schedule();
    const view = await service.getSession(learner(), sessionId);
    expect(view.hostUrl).toBeUndefined();
    expect(view.provisioning).toBeUndefined();
    expect(view.joinUrl).toBeDefined(); // open window
  });

  it('a closed/not-yet-open window raises JoinWindowClosedError carrying joinState', async () => {
    const h = makeService({ ownerId: HOST, enrolled: new Set([LEARNER]), nowIso: NOW_BEFORE });
    const view = await h.service.schedule(host(), COURSE, {
      title: 'X',
      startAt: startDate,
      expectedDurationMinutes: 60,
    });
    const err = await h.service.getJoinCoordinate(learner(), view.id).catch((e) => e);
    expect(err).toBeInstanceOf(JoinWindowClosedError);
    expect((err as JoinWindowClosedError).joinState).toBe('not_yet_open');
  });
});

describe('043 LiveSessionsService — reschedule / cancel (INV-8)', () => {
  const schedule = async (nowIso = NOW_BEFORE) => {
    const h = makeService({ ownerId: HOST, enrolled: new Set([LEARNER]), nowIso });
    h.repo.rosters.set(COURSE, [LEARNER]);
    const view = await h.service.schedule(host(), COURSE, {
      title: 'X',
      startAt: startDate,
      expectedDurationMinutes: 60,
    });
    return { ...h, sessionId: view.id };
  };

  it('reschedule rewrites the pending reminder fireAt (no past-dated fire) and refuses non-scheduled', async () => {
    const { service, repo, sessionId } = await schedule();
    const newStart = new Date('2026-07-02T10:00:00.000Z');
    await service.reschedule(host(), sessionId, { startAt: newStart });
    expect(repo.reminders[0]!.fireAt.toISOString()).toBe('2026-07-02T09:45:00.000Z');
    expect(repo.events.map((e) => e.name)).toContain('LiveSessionRescheduled');
    // after cancel, reschedule is refused (not scheduled)
    await service.cancel(host(), sessionId);
    await expect(
      service.reschedule(host(), sessionId, { startAt: newStart }),
    ).rejects.toBeInstanceOf(InvalidSessionStateError);
  });

  it('cancel voids the pending reminder and is idempotent', async () => {
    const { service, repo, sessionId } = await schedule();
    await service.cancel(host(), sessionId);
    expect(repo.reminders[0]!.firedAt).not.toBeNull(); // voided → never fires for the old time
    expect(repo.events.map((e) => e.name)).toContain('LiveSessionCancelled');
    const again = await service.cancel(host(), sessionId); // idempotent
    expect(again.state).toBe('cancelled');
  });

  it('both refuse a non-instructor', async () => {
    const { service, sessionId } = await schedule();
    const stranger: Principal = { accountId: 'x', tenantId: TENANT, role: 'instructor' };
    await expect(
      service.reschedule(stranger, sessionId, { startAt: startDate }),
    ).rejects.toBeInstanceOf(SessionForbiddenError);
    await expect(service.cancel(stranger, sessionId)).rejects.toBeInstanceOf(SessionForbiddenError);
  });
});

describe('043 LiveSessionsService — attendance (own-only, INV-9)', () => {
  const scheduleWithAttendance = async () => {
    const h = makeService({
      ownerId: HOST,
      enrolled: new Set([LEARNER, 'learner-3']),
      nowIso: NOW_OPEN,
    });
    const view = await h.service.schedule(host(), COURSE, {
      title: 'X',
      startAt: startDate,
      expectedDurationMinutes: 60,
    });
    await h.repo.recordJoin({
      id: 'a1',
      tenantId: TENANT,
      sessionId: view.id,
      participantId: LEARNER,
      joinedAt: startDate,
    });
    return { ...h, sessionId: view.id };
  };

  it('the host sees the full roll; a learner is refused the roll', async () => {
    const { service, sessionId } = await scheduleWithAttendance();
    const roll = await service.attendanceRoll(host(), sessionId);
    expect(roll).toHaveLength(1);
    await expect(service.attendanceRoll(learner(), sessionId)).rejects.toBeInstanceOf(
      SessionForbiddenError,
    );
  });

  it('a learner reads ONLY their own record', async () => {
    const { service, sessionId } = await scheduleWithAttendance();
    const mine = await service.myAttendance(learner(), sessionId);
    expect(mine.attended).toBe(true);
    // another enrolled learner with no record sees attended:false (never another's row)
    const h2 = service;
    const other = await h2.myAttendance(
      { accountId: 'learner-3', tenantId: TENANT, role: 'learner' },
      sessionId,
    );
    expect(other.attended).toBe(false);
  });
});

describe('043 LiveSessionsService — recording (consent fail-closed, INV-6 headline)', () => {
  const scheduleReady = async () => {
    const h = makeService({ ownerId: HOST, enrolled: new Set([LEARNER]), nowIso: NOW_OPEN });
    const settings = await h.repo.upsertSettings(TENANT, { recordingPolicy: 'optional' });
    expect(settings.recordingPolicy).toBe('optional');
    const view = await h.service.schedule(host(), COURSE, {
      title: 'X',
      startAt: startDate,
      expectedDurationMinutes: 60,
      recordingEnabled: true,
    });
    await h.repo.createRecording({
      id: 'r1',
      tenantId: TENANT,
      sessionId: view.id,
      providerAssetId: 'asset-1',
      playbackUrl: 'https://play/asset-1',
      availableAt: startDate,
    });
    return { ...h, sessionId: view.id };
  };

  it('an enrolled learner WITH recording consent gets the playbackUrl', async () => {
    const { service, consent, sessionId } = await scheduleReady();
    consent.granted.add(LEARNER);
    const rec = await service.getRecording(learner(), sessionId);
    expect(rec).toEqual({ available: true, playbackUrl: 'https://play/asset-1' });
  });

  it('an enrolled learner WITHOUT recording consent is refused fail-closed (INV-6)', async () => {
    const { service, sessionId } = await scheduleReady();
    await expect(service.getRecording(learner(), sessionId)).rejects.toBeInstanceOf(
      RecordingConsentRequiredError,
    );
  });

  it('a non-enrolled person is refused (403)', async () => {
    const { service, sessionId } = await scheduleReady();
    await expect(service.getRecording(learner(OUTSIDER), sessionId)).rejects.toBeInstanceOf(
      SessionForbiddenError,
    );
  });

  it('returns available:false when no recording exists yet', async () => {
    const h = makeService({ ownerId: HOST, enrolled: new Set([LEARNER]), nowIso: NOW_OPEN });
    const view = await h.service.schedule(host(), COURSE, {
      title: 'X',
      startAt: startDate,
      expectedDurationMinutes: 60,
    });
    h.consent.granted.add(LEARNER);
    const rec = await h.service.getRecording(learner(), view.id);
    expect(rec).toEqual({ available: false });
  });
});

describe('043 LiveSessionsService — settings (org admin)', () => {
  const admin = (): Principal => ({ accountId: 'admin', tenantId: TENANT, role: 'org_admin' });

  it('non-admin is refused; defaults are returned on first read', async () => {
    const { service } = makeService({ ownerId: HOST, nowIso: NOW_BEFORE });
    await expect(service.getSettings(host())).rejects.toBeInstanceOf(SessionForbiddenError);
    const s = await service.getSettings(admin());
    expect(s).toMatchObject({ activeProvider: 'hosted', recordingPolicy: 'off' });
  });

  it('rejects an invalid recording policy', async () => {
    const { service } = makeService({ ownerId: HOST, nowIso: NOW_BEFORE });
    await expect(
      service.updateSettings(admin(), { recordingPolicy: 'always' as 'off' }),
    ).rejects.toBeInstanceOf(InvalidSessionStateError);
  });
});
