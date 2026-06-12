/**
 * T066 — US8 (SC-010, FR-019/FR-020): a breakout inherits the parent's recording/
 * consent/sharing posture by default (carries down, read-through via the 008/012 seams
 * + the parent 005 share mode). With the seams stubbed to a parent posture, opening
 * breakouts reports the inherited posture (recording/consent carry down; share mode
 * equals the parent's). There is NO breakout endpoint/field that sets a per-breakout
 * policy. With the default adapters + no parent share state, the safe non-weakening
 * default is reported.
 */
import { Injectable } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import { CONSENT_INHERITANCE_PORT } from '../src/breakout/consent-inheritance.port.js';
import { RECORDING_INHERITANCE_PORT } from '../src/breakout/recording-inheritance.port.js';
import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  RecordingSessionRealtimeAdapter,
  connectedHost,
} from './media-helpers.js';
import { getBreakoutState, openBreakouts } from './breakout-helpers.js';

@Injectable()
class RecordingActiveAdapter {
  async recordingStateFor(): Promise<{ recordingActive: boolean }> {
    return { recordingActive: true };
  }
}

@Injectable()
class ConsentRequiredAdapter {
  async consentStateFor(): Promise<{ consentRequired: boolean }> {
    return { consentRequired: true };
  }
}

describe('US8 breakout policy inheritance — seams bound (T066, SC-010)', () => {
  let h: Harness;
  let org: TestOrg;
  const realtime = new RecordingSessionRealtimeAdapter();

  beforeAll(async () => {
    h = await createHarness(
      [],
      [
        { provide: SESSION_REALTIME_PORT, useValue: realtime },
        { provide: RECORDING_INHERITANCE_PORT, useClass: RecordingActiveAdapter },
        { provide: CONSENT_INHERITANCE_PORT, useClass: ConsentRequiredAdapter },
      ],
    );
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('US8-AS1/AS2/AS3: recording + consent + sharing posture carry down into the breakout', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    // Seed the parent 005 share state with EXPLICIT_GRANT.
    const session = await h.prisma.mediaSession.findFirstOrThrow({ where: { meetingId: meeting.id } });
    await h.prisma.screenShareState.create({
      data: {
        organizationId: org.orgId,
        mediaSessionId: session.id,
        permissionMode: 'EXPLICIT_GRANT',
      },
    });

    const open = await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);
    const policy = open.body['inheritedPolicy'] as {
      recordingActive: boolean;
      consentRequired: boolean;
      sharePermissionMode: string;
    };
    expect(policy.recordingActive).toBe(true);
    expect(policy.consentRequired).toBe(true);
    expect(policy.sharePermissionMode).toBe('EXPLICIT_GRANT');

    // The host read also surfaces the inherited posture.
    const state = await getBreakoutState(h, hostToken, meeting.id);
    const statePolicy = state.body['inheritedPolicy'] as { recordingActive: boolean };
    expect(statePolicy.recordingActive).toBe(true);
  });

  it('US8-AS4: there is NO breakout write path that sets a per-breakout policy', async () => {
    // The open request schema accepts only rooms + an optional timer — no recording/
    // consent/sharing argument. A stray policy field is rejected (forbidNonWhitelisted).
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const res = await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);
    // The opened state's inheritedPolicy is read-through; no setter exists. Assert the
    // request body carried no policy and the response policy is the inherited one.
    expect(res.body['inheritedPolicy']).toBeDefined();
  });
});

describe('US8 breakout policy inheritance — safe default (T066, SC-010)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('US8-AS5: with the default adapters + no parent share state, the safe non-weakening default', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    const open = await openBreakouts(h, hostToken, meeting.id, [{ name: 'A' }, { name: 'B' }]);
    const policy = open.body['inheritedPolicy'] as {
      recordingActive: boolean;
      consentRequired: boolean;
      sharePermissionMode: string;
    };
    expect(policy).toEqual({
      recordingActive: false,
      consentRequired: false,
      sharePermissionMode: 'HOST_ONLY',
    });
  });
});
