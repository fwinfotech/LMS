import { UnauthorizedError } from '@repo/shared-kernel';
import { beforeEach, describe, expect, it } from 'vitest';

import type { Principal } from '../../auth/application/policy.service';
import { signPayload } from '../../integrations/domain/signature';
import { liveSignalCanonicalBody } from '../domain/signal-message';
import { provisionPending } from './provision-pending';
import { makeService } from './test-harness';

const TENANT = 'tenant-1';
const HOST = 'host-1';
const COURSE = 'course-1';
const SOURCE = 'hosted';
const SECRET = 'dev-live-provider-secret'; // the dev fallback used when LIVE_PROVIDER_SECRET_HOSTED unset

const host = (): Principal => ({ accountId: HOST, tenantId: TENANT, role: 'instructor' });
const NOW = '2026-07-01T10:00:00.000Z';
const nowSec = Math.floor(new Date(NOW).getTime() / 1000);

/**
 * Build a fully-signed signal. The signature now covers the CANONICAL message
 * (`<source>.<externalId>.<eventType>.<body>`) so the test signer matches the FIX-4 verification — a
 * re-typed/re-keyed/re-sourced replay would no longer verify.
 */
const signedSignal = (
  meta: { source?: string; externalId: string; eventType: string },
  data: Record<string, unknown>,
  ts = nowSec,
) => {
  const source = meta.source ?? SOURCE;
  const body = JSON.stringify(data);
  const canonical = liveSignalCanonicalBody({
    source,
    externalId: meta.externalId,
    eventType: meta.eventType,
    rawBody: body,
  });
  return {
    source,
    externalId: meta.externalId,
    eventType: meta.eventType,
    timestamp: ts,
    signature: signPayload(SECRET, ts, canonical),
    body,
    data,
  };
};

describe('043 receiveSignal — verify + dedup + attendance (INV-4/INV-5)', () => {
  beforeEach(() => {
    delete process.env.LIVE_PROVIDER_SECRET_HOSTED;
  });

  const setup = async (opts: { recording?: boolean } = {}) => {
    const h = makeService({ ownerId: HOST, nowIso: NOW });
    if (opts.recording) await h.repo.upsertSettings(TENANT, { recordingPolicy: 'optional' });
    const view = await h.service.schedule(host(), COURSE, {
      title: 'X',
      startAt: new Date(NOW),
      expectedDurationMinutes: 60,
      recordingEnabled: opts.recording ?? false,
    });
    const session = h.repo.sessions.get(view.id)!;
    return { ...h, sessionId: view.id, pmId: session.providerMeetingId! };
  };

  it('a join then leave accrues attendedSeconds, attributed to the right participant', async () => {
    const { service, repo, sessionId, pmId } = await setup();
    await service.receiveSignal(
      signedSignal(
        { externalId: 'ev-1', eventType: 'participant_joined' },
        { providerMeetingId: pmId, participantId: 'p1', at: '2026-07-01T10:00:00.000Z' },
      ),
    );
    await service.receiveSignal(
      signedSignal(
        { externalId: 'ev-2', eventType: 'participant_left' },
        { providerMeetingId: pmId, participantId: 'p1', at: '2026-07-01T10:30:00.000Z' },
      ),
    );
    const roll = await repo.attendanceRoll(TENANT, sessionId);
    expect(roll).toHaveLength(1);
    expect(roll[0]!.participantId).toBe('p1');
    expect(roll[0]!.attendedSeconds).toBe(30 * 60);
  });

  it('a replayed externalId is a deduped no-op (INV-4)', async () => {
    const { service, repo, pmId } = await setup();
    const signal = signedSignal(
      { externalId: 'ev-dup', eventType: 'participant_joined' },
      { providerMeetingId: pmId, participantId: 'p1', at: NOW },
    );
    const first = await service.receiveSignal(signal);
    const second = await service.receiveSignal(signal);
    expect(first).toEqual({ accepted: true, duplicate: false });
    expect(second).toEqual({ accepted: true, duplicate: true });
    expect(repo.attendance.filter((a) => a.participantId === 'p1')).toHaveLength(1);
  });

  it('FIX 4: a re-TYPED replay (same signature, different eventType) is rejected (401)', async () => {
    const { service, repo, pmId } = await setup();
    // A valid participant_left signal whose signature is then replayed against eventType=recording_ready.
    const legit = signedSignal(
      { externalId: 'ev-retype', eventType: 'participant_left' },
      { providerMeetingId: pmId, participantId: 'p1', at: NOW },
    );
    await expect(
      service.receiveSignal({ ...legit, eventType: 'recording_ready' }),
    ).rejects.toBeInstanceOf(UnauthorizedError);
    expect(repo.signals.size).toBe(0); // never reached the dedup ledger
  });

  it('FIX 4: a re-KEYED replay (same signature, different externalId) is rejected (401)', async () => {
    const { service, repo, pmId } = await setup();
    const legit = signedSignal(
      { externalId: 'ev-orig', eventType: 'participant_joined' },
      { providerMeetingId: pmId, participantId: 'p1', at: NOW },
    );
    // Swapping externalId would bypass the at-most-once dedup ledger if it were unsigned — it must fail.
    await expect(
      service.receiveSignal({ ...legit, externalId: 'ev-swapped' }),
    ).rejects.toBeInstanceOf(UnauthorizedError);
    expect(repo.signals.size).toBe(0);
  });

  it('FIX 4: a re-SOURCED replay (same signature, different source) is rejected (401)', async () => {
    const { service, repo, pmId } = await setup();
    const legit = signedSignal(
      { externalId: 'ev-src', eventType: 'participant_joined' },
      { providerMeetingId: pmId, participantId: 'p1', at: NOW },
    );
    await expect(
      service.receiveSignal({ ...legit, source: 'other-provider' }),
    ).rejects.toBeInstanceOf(UnauthorizedError);
    expect(repo.signals.size).toBe(0);
  });

  it('a forged signature is rejected (401) and never recorded', async () => {
    const { service, repo, pmId } = await setup();
    const data = { providerMeetingId: pmId, participantId: 'p1', at: NOW };
    await expect(
      service.receiveSignal({
        source: SOURCE,
        externalId: 'ev-bad',
        eventType: 'participant_joined',
        timestamp: nowSec,
        body: JSON.stringify(data),
        signature: 'deadbeef',
        data,
      }),
    ).rejects.toBeInstanceOf(UnauthorizedError);
    expect(repo.signals.size).toBe(0); // never recorded
    expect(repo.attendance).toHaveLength(0);
  });

  it('a stale timestamp is rejected (401)', async () => {
    const { service } = await setup();
    const staleSec = nowSec - 10_000;
    await expect(
      service.receiveSignal(
        signedSignal(
          { externalId: 'ev-stale', eventType: 'participant_joined' },
          { providerMeetingId: 'pm', participantId: 'p1', at: NOW },
          staleSec,
        ),
      ),
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it('a recording_ready signal creates exactly one Recording (recordingEnabled session)', async () => {
    const { service, repo, sessionId, pmId } = await setup({ recording: true });
    await service.receiveSignal(
      signedSignal(
        { externalId: 'ev-rec', eventType: 'recording_ready' },
        {
          providerMeetingId: pmId,
          providerAssetId: 'asset-1',
          playbackUrl: 'https://play/asset-1',
        },
      ),
    );
    expect(repo.recordings.get(sessionId)).toEqual({
      playbackUrl: 'https://play/asset-1',
      availableAt: new Date(NOW),
    });
  });

  it('NO-RECORDING-ASSET-WHEN-DISABLED: recording_ready for a recordingEnabled=false session creates NO Recording (FIX 2)', async () => {
    const { service, repo, sessionId, pmId } = await setup(); // recording OFF by default
    const res = await service.receiveSignal(
      signedSignal(
        { externalId: 'ev-rec-off', eventType: 'recording_ready' },
        {
          providerMeetingId: pmId,
          providerAssetId: 'asset-x',
          playbackUrl: 'https://play/asset-x',
        },
      ),
    );
    expect(res).toEqual({ accepted: true, duplicate: false }); // accepted + deduped, but...
    expect(repo.recordings.get(sessionId)).toBeUndefined(); // ...NO Recording persisted
  });

  it('an unresolvable participant is never mis-attributed (INV-5)', async () => {
    const { service, repo, pmId } = await setup();
    const res = await service.receiveSignal(
      signedSignal(
        { externalId: 'ev-noid', eventType: 'participant_joined' },
        { providerMeetingId: pmId, at: NOW }, // no participantId
      ),
    );
    expect(res).toEqual({ accepted: true, duplicate: false }); // deduped/accepted
    expect(repo.attendance).toHaveLength(0); // but NOT attributed
  });
});

describe('043 provisionPending — provider-recovery retry (FR-002)', () => {
  it('provisions a pending session when the provider recovers; never double-provisions', async () => {
    const h = makeService({ ownerId: HOST, nowIso: NOW, providerFail: true });
    const view = await h.service.schedule(host(), COURSE, {
      title: 'X',
      startAt: new Date(NOW),
      expectedDurationMinutes: 60,
    });
    expect(h.repo.sessions.get(view.id)!.provisioning).toBe('pending_provider');

    // provider recovers
    h.provider.fail = false;
    const result = await provisionPending(h.repo, h.provider, {});
    expect(result.provisioned).toBe(1);
    expect(h.repo.sessions.get(view.id)!.provisioning).toBe('ready');
    expect(h.repo.sessions.get(view.id)!.joinUrl).not.toBeNull();

    // a second run finds nothing pending — no double-provision
    const again = await provisionPending(h.repo, h.provider, {});
    expect(again.provisioned).toBe(0);
  });

  it('leaves the session pending (not lost) on continued provider failure', async () => {
    const h = makeService({ ownerId: HOST, nowIso: NOW, providerFail: true });
    const view = await h.service.schedule(host(), COURSE, {
      title: 'X',
      startAt: new Date(NOW),
      expectedDurationMinutes: 60,
    });
    const result = await provisionPending(h.repo, h.provider, {}); // still failing
    expect(result.provisioned).toBe(0);
    expect(result.stillPending).toBe(1);
    expect(h.repo.sessions.get(view.id)).toBeDefined(); // never lost
    expect(h.repo.sessions.get(view.id)!.provisioning).toBe('pending_provider');
  });
});
