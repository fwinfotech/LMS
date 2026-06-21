import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  addMember,
  api,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestMember,
  type TestOrg,
} from './helpers.js';

/**
 * T061 — authorization is default-deny and the Auditor is read-only everywhere
 * (feature 019, SC-012, FR-025). Across every owned config-write route an AUDITOR
 * is 403 and an Owner/Admin without MFA is 403 MFA_ENROLLMENT_REQUIRED; reads
 * succeed for the Auditor and are 403 for a role lacking integration:read.
 */
describe('Integration authorization matrix (feature 019)', () => {
  let h: Harness;
  let org: TestOrg;
  let auditor: TestMember;
  let noMfaAdmin: TestMember;
  let host: TestMember;
  const base = (): string => `/orgs/${org.orgId}/integrations`;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
    auditor = await addMember(h, org, 'AUDITOR');
    noMfaAdmin = await addMember(h, org, 'ADMIN'); // no MFA
    host = await addMember(h, org, 'HOST');
  });

  afterAll(async () => {
    await h.close();
  });

  const writeRoutes: Array<{ method: 'POST' | 'PATCH'; path: () => string; body?: unknown }> = [
    {
      method: 'POST',
      path: () => `${base()}/credentials`,
      body: { kind: 'API_KEY', label: 'x', mappedRole: 'HOST' },
    },
    {
      method: 'POST',
      path: () => `${base()}/webhooks`,
      body: { url: 'https://e.test/h', eventTypes: ['meeting.created'] },
    },
    { method: 'POST', path: () => `${base()}/calendar/connect`, body: { provider: 'GOOGLE' } },
  ];

  it('every config-write route: AUDITOR → 403; no-MFA Admin → 403 MFA_ENROLLMENT_REQUIRED', async () => {
    for (const route of writeRoutes) {
      const audit = await api(h, route.method, route.path(), {
        token: auditor.accessToken,
        body: route.body,
      });
      expect(audit.status, `${route.path()} auditor`).toBe(403);

      const noMfa = await api(h, route.method, route.path(), {
        token: noMfaAdmin.accessToken,
        body: route.body,
      });
      expect(noMfa.status, `${route.path()} no-mfa`).toBe(403);
      expect(noMfa.body['code']).toBe('MFA_ENROLLMENT_REQUIRED');
    }
  });

  it('read routes: AUDITOR succeeds (read-only preserved); a role lacking integration:read → 403', async () => {
    const reads = [
      `${base()}/credentials`,
      `${base()}/webhooks`,
      `${base()}/webhooks/event-catalog`,
      `${base()}/webhooks/deliveries`,
      `${base()}/calendar`,
    ];
    for (const path of reads) {
      const audit = await api(h, 'GET', path, { token: auditor.accessToken });
      expect(audit.status, `${path} auditor`).toBe(200);

      // HOST lacks integration:read → 403.
      const denied = await api(h, 'GET', path, { token: host.accessToken });
      expect(denied.status, `${path} host`).toBe(403);
    }
  });
});
