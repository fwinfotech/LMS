/**
 * T014 — Article XI regression guard: with the SAFE-DEFAULT RecordedAttendanceVerdictAdapter
 * bound (the value 011 used before 013's real engine), satisfying an ATTENDANCE / CERTIFICATE
 * required step still flips PENDING→SATISFIED with satisfactionSource 'RECORDED'. This proves
 * T013's delegation did NOT regress 011's prior behavior — the real engine (T054) only
 * changes the verdict, not 011's row/gate/satisfy contract.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  ATTENDANCE_VERDICT_PORT,
  RecordedAttendanceVerdictAdapter,
} from '../src/templates/attendance-verdict.port.js';
import { admittedHost } from './media-helpers.js';

describe('011 verdict-port default — ATTENDANCE/CERTIFICATE satisfy with RECORDED (T014)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    // Override the ATTENDANCE_VERDICT_PORT back to the safe default for this suite.
    h = await createHarness(
      [],
      [{ provide: ATTENDANCE_VERDICT_PORT, useClass: RecordedAttendanceVerdictAdapter }],
    );
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  async function meetingWithStep(
    stepType: 'ATTENDANCE' | 'CERTIFICATE',
  ): Promise<{ meetingId: string; hostToken: string }> {
    const { meeting, hostToken } = await admittedHost(h, org, org.owner.accessToken);
    await h.prisma.meetingRequiredStep.create({
      data: {
        organizationId: org.orgId,
        meetingId: meeting.id,
        stepType,
        status: 'PENDING',
        correlationId: 'test',
      },
    });
    return { meetingId: meeting.id, hostToken };
  }

  for (const stepType of ['ATTENDANCE', 'CERTIFICATE'] as const) {
    it(`satisfy(${stepType}) flips PENDING→SATISFIED with source RECORDED (default adapter)`, async () => {
      const { meetingId, hostToken } = await meetingWithStep(stepType);
      const res = await api(
        h,
        'POST',
        `/session/${meetingId}/required-steps/${stepType}/satisfy`,
        { body: { sessionToken: hostToken } },
      );
      expect(res.status).toBe(200);
      expect(res.body['status']).toBe('SATISFIED');
      expect(res.body['satisfactionSource']).toBe('RECORDED');
    });
  }
});
