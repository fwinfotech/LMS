/**
 * T069 — SC-012/FR-009: the template-policy seam. A TemplateSharePolicyPort stub
 * returning a non-default policy (EXPLICIT_GRANT with a pre-grant, simulating
 * education instructor-only) sets the room's initial permissionMode on the first
 * share-relevant action; with the default HostOnlySharePolicyAdapter the safe
 * HOST_ONLY applies; a host's later explicit policy change OVERRIDES the template
 * default and is recorded — the seam is consumed with a safe default and replaced,
 * not rebuilt, when 011 lands.
 */
import { Injectable } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SESSION_REALTIME_PORT } from '../src/media/session-realtime.port.js';
import {
  TEMPLATE_SHARE_POLICY_PORT,
  type TemplateSharePolicy,
} from '../src/media/template-share-policy.port.js';
import {
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  connectedHost,
  getShare,
  RecordingSessionRealtimeAdapter,
  setSharePolicy,
  startShare,
} from './media-helpers.js';

/** A stub returning a non-default education-style policy (instructor-only). */
@Injectable()
class EducationTemplateAdapter {
  async defaultPolicyFor(): Promise<TemplateSharePolicy> {
    return { permissionMode: 'EXPLICIT_GRANT' };
  }
}

describe('Screen-share template seam (T069, SC-012)', () => {
  let h: Harness;
  let org: TestOrg;
  const realtime = new RecordingSessionRealtimeAdapter();

  beforeAll(async () => {
    h = await createHarness(
      [],
      [
        { provide: SESSION_REALTIME_PORT, useValue: realtime },
        { provide: TEMPLATE_SHARE_POLICY_PORT, useClass: EducationTemplateAdapter },
      ],
    );
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('the room initial permissionMode matches the template stub on first share action', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    // The host can always share; the first start lazily seeds the state from the seam.
    await startShare(h, hostToken, meeting.id, 'SCREEN');
    const state = await h.prisma.screenShareState.findFirstOrThrow({
      where: { mediaSession: { meetingId: meeting.id } },
    });
    expect(state.permissionMode).toBe('EXPLICIT_GRANT');

    const view = await getShare(h, hostToken, meeting.id);
    expect(view.body['permissionMode']).toBe('EXPLICIT_GRANT');
  });

  it("a host's explicit policy change overrides the template default and is recorded", async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    await startShare(h, hostToken, meeting.id, 'SCREEN'); // seeds EXPLICIT_GRANT
    const change = await setSharePolicy(h, hostToken, meeting.id, 'HOST_ONLY');
    expect(change.status).toBe(200);
    expect(change.body['previousPermissionMode']).toBe('EXPLICIT_GRANT');
    expect(change.body['permissionMode']).toBe('HOST_ONLY');
    const session = await h.prisma.mediaSession.findFirstOrThrow({
      where: { meetingId: meeting.id },
    });
    const recorded = await findAuditEvents(h, {
      action: 'screen_share.policy_changed',
      targetId: session.id,
    });
    expect(recorded.length).toBeGreaterThanOrEqual(1);
  });
});

describe('Screen-share template seam — safe default (T069)', () => {
  let h: Harness;
  let org: TestOrg;
  const realtime = new RecordingSessionRealtimeAdapter();

  beforeAll(async () => {
    h = await createHarness([], [{ provide: SESSION_REALTIME_PORT, useValue: realtime }]);
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('with the default HostOnlySharePolicyAdapter the safe HOST_ONLY applies', async () => {
    const { meeting, hostToken } = await connectedHost(h, org, org.owner.accessToken);
    await startShare(h, hostToken, meeting.id, 'SCREEN');
    const state = await h.prisma.screenShareState.findFirstOrThrow({
      where: { mediaSession: { meetingId: meeting.id } },
    });
    expect(state.permissionMode).toBe('HOST_ONLY');
  });
});
