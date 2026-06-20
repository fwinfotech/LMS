import { describe, expect, it } from 'vitest';

import { ScoreUnauthenticatedError, ScoreUnboundError } from '../../domain/errors';
import { type Harness, makeHarness } from './fakes';

const learner = { accountId: 'learner-1', tenantId: 'org-1', role: 'learner' as const };
const admin = { accountId: 'admin-1', tenantId: 'org-1', role: 'org_admin' as const };

const launchedToolWithBinding = async (h: Harness, bind = true) => {
  const tool = await h.service.registerTool(admin, {
    issuer: 'https://tool.example',
    clientId: 'client-1',
    loginUrl: 'https://tool.example/login',
    launchUrl: 'https://tool.example/launch',
    jwksUrl: 'https://tool.example/jwks',
    agsEnabled: bind,
  });
  const placement = await h.service.placeTool(admin, 'course-1', 'lesson-1', { toolId: tool.id });
  const init = await h.service.initiateLaunch(learner, placement.placementId);
  await h.service.issueLaunch({ state: init.state, nonce: init.nonce });
  return { launchId: init.launchId, placementId: placement.placementId };
};

const validScore = { userId: 'learner-1', scoreGiven: 8, scoreMaximum: 10 };

describe('acceptAgsScore (052)', () => {
  it('writes back a verified score exactly once for the launched resource', async () => {
    const h = makeHarness();
    const { launchId } = await launchedToolWithBinding(h);
    await h.service.acceptAgsScore(launchId, validScore, { token: 'tool-jwt' });
    expect(h.grades.calls).toHaveLength(1);
    expect(h.grades.calls[0]?.value).toBeCloseTo(0.8);
    expect(h.grades.calls[0]?.learnerId).toBe('learner-1');
  });

  it('replays no-op after finalization (exactly-once-effective)', async () => {
    const h = makeHarness();
    const { launchId } = await launchedToolWithBinding(h);
    await h.service.acceptAgsScore(launchId, validScore, { token: 'tool-jwt' });
    await h.service.acceptAgsScore(launchId, validScore, { token: 'tool-jwt' });
    expect(h.grades.calls).toHaveLength(1);
  });

  it('rejects a score with no matching launch (403, unauthenticated)', async () => {
    const h = makeHarness();
    await expect(
      h.service.acceptAgsScore('no-such-launch', validScore, { token: 'tool-jwt' }),
    ).rejects.toBeInstanceOf(ScoreUnauthenticatedError);
    expect(h.grades.calls).toHaveLength(0);
  });

  it('rejects a forged token (signature fails) and writes nothing', async () => {
    const h = makeHarness();
    const { launchId } = await launchedToolWithBinding(h);
    h.verifier.shouldFail = true;
    await expect(
      h.service.acceptAgsScore(launchId, validScore, { token: 'forged' }),
    ).rejects.toThrow();
    expect(h.grades.calls).toHaveLength(0);
  });

  it('rejects an unbound activity score (fail-closed) and records it', async () => {
    const h = makeHarness();
    // place with agsEnabled=false so no binding is auto-created
    const { launchId } = await launchedToolWithBinding(h, false);
    await expect(
      h.service.acceptAgsScore(launchId, validScore, { token: 'tool-jwt' }),
    ).rejects.toBeInstanceOf(ScoreUnboundError);
    expect(h.grades.calls).toHaveLength(0);
  });

  it('rejects a malformed AGS payload', async () => {
    const h = makeHarness();
    const { launchId } = await launchedToolWithBinding(h);
    await expect(
      h.service.acceptAgsScore(launchId, { userId: 'x', scoreGiven: 1 }, { token: 't' }),
    ).rejects.toThrow();
  });
});
