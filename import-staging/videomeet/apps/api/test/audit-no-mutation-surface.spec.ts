/**
 * T025 (feature 009 US2) — the STRUCTURAL no-mutation guarantee (SC-002/FR-007):
 * the AuditEventsRepository exposes create/read ONLY; there is NO write route
 * under /audit/** in the booted app. Probed behaviorally: a mutating method on an
 * audit path is unrouted (404), never accepted.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditEventsRepository } from '../src/audit/audit-events.repository.js';
import {
  api,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';

describe('Audit no-mutation surface (T025)', () => {
  let h: Harness;
  let org: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    org = await createOrgWithOwner(h);
  });

  afterAll(async () => {
    await h.close();
  });

  it('the repository exposes only create + read (no update/delete path)', () => {
    const repo = h.app.get(AuditEventsRepository) as unknown as Record<string, unknown>;
    expect(typeof repo['create']).toBe('function');
    expect(typeof repo['findByTarget']).toBe('function');
    for (const forbidden of ['update', 'delete', 'updateMany', 'deleteMany', 'upsert']) {
      expect(repo[forbidden]).toBeUndefined();
    }
  });

  it('no POST/PATCH/PUT/DELETE route exists under /audit/** (every mutating method is unrouted → 404)', async () => {
    const paths = [
      `/orgs/${org.orgId}/audit/events`,
      `/orgs/${org.orgId}/audit/events/${'00000000-0000-0000-0000-000000000000'}`,
      `/orgs/${org.orgId}/audit/identity-events`,
      `/orgs/${org.orgId}/audit/verify`,
      `/orgs/${org.orgId}/audit/sessions/none/timeline`,
      `/orgs/${org.orgId}/audit/sessions/none/evidence-pack`,
    ];
    for (const path of paths) {
      for (const method of ['POST', 'PATCH', 'PUT', 'DELETE'] as const) {
        const res = await api(h, method, path, {
          token: org.owner.accessToken,
          body: {},
        });
        // An unrouted method on a known path → 404 (Nest's RouterExplorer never
        // registered it). A 200/201/403 would mean a write route EXISTS.
        expect(res.status, `${method} ${path}`).toBe(404);
      }
    }
  });
});
