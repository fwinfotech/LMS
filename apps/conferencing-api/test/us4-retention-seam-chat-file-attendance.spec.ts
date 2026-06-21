/**
 * T023 — US4 CRITICAL PATH (b) (SC-004, FR-008/FR-017): the remaining frozen-seam proofs
 * (chat / file / attendance), all interfaces UNCHANGED. Each asserts the org value flows
 * through the same port signature (binding swapped, owning service untouched); the no-row
 * default stays the safe behavior.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  ATTENDANCE_RETENTION_PORT,
  type AttendanceRetentionPort,
} from '../src/attendance/attendance-retention.port.js';
import {
  computeRetentionDueAt,
  RETENTION_POLICY_PORT,
  type RetentionPolicyPort,
} from '../src/chat/retention-policy.port.js';
import {
  computeFileRetentionDueAt,
  FILE_RETENTION_POLICY_PORT,
  type FileRetentionPolicyPort,
} from '../src/files/file-retention-policy.port.js';
import { putRetention, seedEndedSession, seedFile } from './admin-helpers.js';
import { createHarness, createOrgWithOwner, type Harness, type TestOrg } from './helpers.js';

const DAY_MS = 24 * 60 * 60 * 1000;

describe('US4 — chat/file/attendance retention seams (T023, CRITICAL PATH b)', () => {
  let h: Harness;
  let org: TestOrg;
  let chatPort: RetentionPolicyPort;
  let filePort: FileRetentionPolicyPort;
  let attendancePort: AttendanceRetentionPort;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    chatPort = h.app.get<RetentionPolicyPort>(RETENTION_POLICY_PORT);
    filePort = h.app.get<FileRetentionPolicyPort>(FILE_RETENTION_POLICY_PORT);
    attendancePort = h.app.get<AttendanceRetentionPort>(ATTENDANCE_RETENTION_PORT);
  });

  afterAll(async () => {
    await h.close();
  });

  it('CHAT: set CHAT=14 → retentionFor.retainUntil = meetingEndedAt + 14d (unchanged port)', async () => {
    await putRetention(h, org.orgId, org.owner.accessToken, 'CHAT', {
      mode: 'DAYS',
      retentionDays: 14,
    });
    const endedAt = new Date('2026-02-01T00:00:00.000Z');
    const scope = await seedEndedSession(h, org, endedAt);
    const decision = await chatPort.retentionFor({
      meetingId: scope.meetingId,
      meetingEndedAt: endedAt,
    });
    expect(decision.retainUntil?.getTime()).toBe(endedAt.getTime() + 14 * DAY_MS);
    // The pure due-time computation (the sweeper buckets by this) reflects it.
    expect(
      computeRetentionDueAt({
        meetingEndedAt: endedAt,
        retainUntil: decision.retainUntil,
      })?.getTime(),
    ).toBe(endedAt.getTime() + 14 * DAY_MS);
  });

  it('FILE: set FILE=90 → policyFor.retainUntil = file.createdAt + 90d (unchanged port)', async () => {
    await putRetention(h, org.orgId, org.owner.accessToken, 'FILE', {
      mode: 'DAYS',
      retentionDays: 90,
    });
    const createdAt = new Date('2026-03-01T00:00:00.000Z');
    const scope = await seedEndedSession(h, org, createdAt);
    const fileId = await seedFile(h, org, scope.meetingId, { createdAt });
    const decision = await filePort.policyFor(fileId);
    expect(decision.retainUntil?.getTime()).toBe(createdAt.getTime() + 90 * DAY_MS);
    // Fed into the pure file due-time computation (earliest of expiresAt + retainUntil).
    expect(
      computeFileRetentionDueAt({ expiresAt: null, retainUntil: decision.retainUntil })?.getTime(),
    ).toBe(createdAt.getTime() + 90 * DAY_MS);
  });

  it('ATTENDANCE: set ATTENDANCE=365 → policyFor returns a non-null retainUntil (was never-due)', async () => {
    const endedAt = new Date('2026-04-01T00:00:00.000Z');
    const scope = await seedEndedSession(h, org, endedAt);

    // Before any org row, the default is never-due.
    const before = await attendancePort.policyFor({
      organizationId: org.orgId,
      meetingId: scope.meetingId,
    });
    expect(before.retainUntil).toBeNull();

    await putRetention(h, org.orgId, org.owner.accessToken, 'ATTENDANCE', {
      mode: 'DAYS',
      retentionDays: 365,
    });
    const after = await attendancePort.policyFor({
      organizationId: org.orgId,
      meetingId: scope.meetingId,
    });
    expect(after.retainUntil?.getTime()).toBe(endedAt.getTime() + 365 * DAY_MS);
    expect(after.legalHold).toBe(false);
  });
});
