/**
 * T022 — US4 CRITICAL PATH (b) (SC-004, FR-008/FR-017): the RECORDING seam proof through
 * the UNCHANGED RECORDING_RETENTION_POLICY_PORT. Setting RECORDING=30 via the admin PUT
 * makes a finalized recording's retentionDueAt = meetingEndedAt + 30d through the org
 * adapter (same signature; recording.service.ts untouched); the 008 sweep then deletes
 * it. The default (no row) stays the env window.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  putRetention,
  seedEndedSession,
  seedFinalizedRecording,
} from './admin-helpers.js';
import {
  RECORDING_RETENTION_POLICY_PORT,
  type RecordingRetentionPolicyPort,
} from '../src/recording/recording-retention-policy.port.js';
import { RecordingRetentionSweeper } from '../src/recording/recording-retention.sweeper.js';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('US4 — recording retention seam (T022, CRITICAL PATH b)', () => {
  let h: Harness;
  let org: TestOrg;
  let port: RecordingRetentionPolicyPort;
  let sweeper: RecordingRetentionSweeper;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    port = h.app.get<RecordingRetentionPolicyPort>(RECORDING_RETENTION_POLICY_PORT);
    sweeper = h.app.get(RecordingRetentionSweeper);
  });

  afterAll(async () => {
    await h.close();
  });

  it('the org value flows through the UNCHANGED port: retentionDueAt = meetingEndedAt + 30d', async () => {
    await putRetention(h, org.orgId, org.owner.accessToken, 'RECORDING', {
      mode: 'DAYS',
      retentionDays: 30,
    });
    const endedAt = new Date('2026-01-01T00:00:00.000Z');
    const scope = await seedEndedSession(h, org, endedAt);

    // The same policyFor({meetingId, meetingEndedAt, vertical}) signature (binding swapped).
    const decision = await port.policyFor({
      meetingId: scope.meetingId,
      meetingEndedAt: endedAt,
      vertical: null,
    });
    expect(decision.retainUntil?.getTime()).toBe(endedAt.getTime() + 30 * DAY_MS);
    expect(decision.legalHold).toBe(false);
  });

  it('a live recording (meetingEndedAt null) is never due (Article X)', async () => {
    const decision = await port.policyFor({
      meetingId: 'any',
      meetingEndedAt: null,
      vertical: null,
    });
    expect(decision.retainUntil).toBeNull();
  });

  it('the 008 sweep deletes a recording past the org-derived due time (the sweep is the authority)', async () => {
    const endedAt = new Date(Date.now() - 100 * DAY_MS); // well past 30d ago
    const scope = await seedEndedSession(h, org, endedAt);
    const recordingId = await seedFinalizedRecording(h, org, scope, {
      retentionDueAt: new Date(Date.now() - DAY_MS), // due (past)
    });

    await sweeper.sweepDueRecordings();
    const after = await h.prisma.recording.findFirstOrThrow({ where: { id: recordingId } });
    expect(after.status).toBe('DELETED_BY_RETENTION');
  });
});
