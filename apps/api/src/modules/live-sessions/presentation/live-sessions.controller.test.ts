import { randomUUID } from 'node:crypto';

import { ValidationFailedError } from '@repo/shared-kernel';
import { describe, expect, it, vi } from 'vitest';

import type { Principal } from '../../auth/application/policy.service';
import type { LiveSessionsService } from '../application/live-sessions.service';
import { LiveSessionsController } from './live-sessions.controller';
import { LiveSignalController } from './live-signal.controller';

const user: Principal = { accountId: randomUUID(), tenantId: randomUUID(), role: 'instructor' };
const START = '2026-07-01T10:00:00.000Z';

const build = () => {
  const svc = {
    schedule: vi.fn(async () => ({ id: 's1' })),
    reschedule: vi.fn(async () => ({ id: 's1' })),
    cancel: vi.fn(async () => ({ id: 's1', state: 'cancelled' })),
    listForCourse: vi.fn(async () => ({ items: [], page: 1, pageSize: 20, total: 0 })),
    getJoinCoordinate: vi.fn(async () => ({ joinUrl: 'u' })),
    receiveSignal: vi.fn(async () => ({ accepted: true, duplicate: false })),
  };
  return {
    controller: new LiveSessionsController(svc as unknown as LiveSessionsService),
    signal: new LiveSignalController(svc as unknown as LiveSessionsService),
    svc,
  };
};

describe('LiveSessionsController — Idempotency-Key enforcement (043 T051)', () => {
  it('requires Idempotency-Key on schedule/reschedule/cancel (422 without)', () => {
    const { controller } = build();
    const body = { title: 'X', startAt: START, expectedDurationMinutes: 60 };
    expect(() => controller.schedule(user, 'c1', body, undefined)).toThrow(ValidationFailedError);
    expect(() => controller.reschedule(user, 's1', { startAt: START }, '')).toThrow(
      ValidationFailedError,
    );
    expect(() => controller.cancel(user, 's1', undefined)).toThrow(ValidationFailedError);
  });

  it('passes the parsed body through with an Idempotency-Key present', async () => {
    const { controller, svc } = build();
    await controller.schedule(
      user,
      'c1',
      { title: 'Algebra', startAt: START, expectedDurationMinutes: 60, recordingEnabled: true },
      'idem-1',
    );
    expect(svc.schedule).toHaveBeenCalledWith(
      user,
      'c1',
      expect.objectContaining({ title: 'Algebra', recordingEnabled: true }),
    );
  });
});

describe('LiveSignalController — Zod boundary (043 T053)', () => {
  it('rejects a malformed body (422, Zod) — no JwtAuthGuard needed', async () => {
    const { signal } = build();
    await expect(signal.receive('hosted', { bogus: true })).rejects.toBeInstanceOf(
      ValidationFailedError,
    );
  });

  it('forwards a well-formed signal, signing the canonical JSON of data', async () => {
    const { signal, svc } = build();
    const res = await signal.receive('hosted', {
      externalId: 'ev-1',
      eventType: 'participant_joined',
      timestamp: 1_800_000_000,
      signature: 'abc',
      data: { providerMeetingId: 'pm', participantId: 'p1' },
    });
    expect(res).toEqual({ accepted: true, duplicate: false });
    expect(svc.receiveSignal).toHaveBeenCalledWith(
      expect.objectContaining({
        source: 'hosted',
        externalId: 'ev-1',
        body: JSON.stringify({ providerMeetingId: 'pm', participantId: 'p1' }),
      }),
    );
  });
});
