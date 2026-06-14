import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';
import {
  connectCalendar,
  createSubscription,
  issueApiKey,
} from './integration-helpers.js';

/**
 * T062 — zero cross-organization exposure across every surface (feature 019,
 * SC-013, FR-026). Enforced at the data-access layer + the org-scoped machine-auth.
 */
describe('Integration tenant isolation (feature 019)', () => {
  let h: Harness;
  let orgA: TestOrg;
  let orgB: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    orgA = await createOrgWithOwner(h);
    orgB = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('every /orgs/<orgB>/integrations route → 404 for an org-A viewer', async () => {
    const routes = [
      `/orgs/${orgB.orgId}/integrations/credentials`,
      `/orgs/${orgB.orgId}/integrations/webhooks`,
      `/orgs/${orgB.orgId}/integrations/webhooks/deliveries`,
      `/orgs/${orgB.orgId}/integrations/calendar`,
    ];
    for (const path of routes) {
      const res = await api(h, 'GET', path, { token: orgA.owner.accessToken });
      expect(res.status, path).toBe(404);
    }
  });

  it("an org-A machine credential can never reach org B's data (cross-org → 404)", async () => {
    const key = await issueApiKey(h, orgA, { mappedRole: 'OWNER' });
    const cross = await api(h, 'GET', `/orgs/${orgB.orgId}/meetings`, {
      token: key.secret,
    });
    expect(cross.status).toBe(404);
  });

  it("org A's subscriptions never appear in org B's reads", async () => {
    await createSubscription(h, orgA.orgId, orgA.owner.accessToken, {
      url: 'https://a.test/h',
      eventTypes: ['meeting.created'],
    });
    const bList = await api(h, 'GET', `/orgs/${orgB.orgId}/integrations/webhooks`, {
      token: orgB.owner.accessToken,
    });
    expect(bList.status).toBe(200);
    expect((bList.body['items'] as unknown[]).length).toBe(0);
  });

  it("org A's calendar connections never appear in org B's reads", async () => {
    await connectCalendar(h, orgA.orgId, orgA.owner.accessToken, { provider: 'GOOGLE' });
    const bList = await api(h, 'GET', `/orgs/${orgB.orgId}/integrations/calendar`, {
      token: orgB.owner.accessToken,
    });
    expect(bList.status).toBe(200);
    expect((bList.body['items'] as unknown[]).length).toBe(0);
  });
});
