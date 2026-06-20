import { describe, expect, it } from 'vitest';

import { LaunchRejectedError, PackageForbiddenError } from '../../domain/errors';
import { type Harness, makeHarness } from './fakes';

const learner = { accountId: 'learner-1', tenantId: 'org-1', role: 'learner' as const };
const admin = { accountId: 'admin-1', tenantId: 'org-1', role: 'org_admin' as const };

const seedPlacement = async (h: Harness) => {
  const tool = await h.service.registerTool(admin, {
    issuer: 'https://tool.example',
    clientId: 'client-1',
    loginUrl: 'https://tool.example/login',
    launchUrl: 'https://tool.example/launch',
    jwksUrl: 'https://tool.example/jwks',
    agsEnabled: true,
  });
  const placement = await h.service.placeTool(admin, 'course-1', 'lesson-1', { toolId: tool.id });
  return placement.placementId;
};

describe('initiateLaunch / issueLaunch (052)', () => {
  it('issues an id_token whose claims are derived only from principal + placement', async () => {
    const h = makeHarness();
    const placementId = await seedPlacement(h);
    const init = await h.service.initiateLaunch(learner, placementId);
    const { idToken } = await h.service.issueLaunch({ state: init.state, nonce: init.nonce });
    const body = JSON.parse(Buffer.from(idToken.split('.')[1] ?? '', 'base64url').toString('utf8'));
    expect(body.sub).toBe('learner-1');
    expect(body.aud).toBe('client-1');
    expect(body.nonce).toBe(init.nonce);
    expect(body['https://purl.imsglobal.org/spec/lti/claim/roles']).toEqual([
      'http://purl.imsglobal.org/vocab/lis/v2/membership#Learner',
    ]);
  });

  it('rejects a launch with a forged state/nonce and records it', async () => {
    const h = makeHarness();
    const placementId = await seedPlacement(h);
    const init = await h.service.initiateLaunch(learner, placementId);
    await expect(
      h.service.issueLaunch({ state: 'forged', nonce: init.nonce }),
    ).rejects.toBeInstanceOf(LaunchRejectedError);
    const launch = await h.launches.findByNonce(init.nonce);
    expect(launch?.status).toBe('rejected');
  });

  it('rejects an unknown nonce', async () => {
    const h = makeHarness();
    await expect(h.service.issueLaunch({ state: 's', nonce: 'unknown' })).rejects.toBeInstanceOf(
      LaunchRejectedError,
    );
  });

  it('refuses initiate for a non-enrolled learner', async () => {
    const h = makeHarness();
    const placementId = await seedPlacement(h);
    h.enrollment.enrolled = false;
    await expect(h.service.initiateLaunch(learner, placementId)).rejects.toBeInstanceOf(
      PackageForbiddenError,
    );
  });
});
