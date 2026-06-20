/**
 * 041 (US2, FR-003/FR-004 / SC-002) — the cross-cutting tenant-isolation MATRIX.
 *
 * This is the always-on backstop that sits ON TOP of the ~22 per-feature
 * *-tenant-isolation.spec.ts suites (which stay). It encodes, as a single
 * DECLARATIVE table, one representative org-scoped GET per domain and proves the
 * Article VII guarantee uniformly: org A's token on org B's path → 404 + body
 * code 'NOT_FOUND' (indistinguishable from nonexistent — the @OrgScoped guard's
 * FR-010 behavior, permissions.guard.ts), AND a positive control (org B's token
 * on its own path → 200) so the matrix can NEVER pass by 404-ing everything.
 *
 * TO ADD A NEW ORG-SCOPED SURFACE: add ONE row to ISOLATION_MATRIX below. No new
 * spec file is needed — that is the whole point of this matrix.
 *
 * The leaky-probe red proof (a deliberately mis-scoped row that makes the matrix
 * FAIL, then removed) is recorded in the 041 implementation evidence.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  api,
  createHarness,
  createOrgWithOwner,
  type Harness,
  type TestOrg,
} from './helpers.js';

interface IsolationRow {
  /** Human label (the domain). */
  readonly label: string;
  readonly method: 'GET';
  /** Builds the org-scoped path for a given orgId. */
  readonly path: (orgId: string) => string;
}

/**
 * One representative org-scoped GET per domain. Each route is a plain list/read
 * an org owner can call immediately after org creation (returns 200, possibly an
 * empty collection) and which 404s for a foreign org via @OrgScoped.
 */
export const ISOLATION_MATRIX: readonly IsolationRow[] = [
  { label: 'admin', method: 'GET', path: (o) => `/orgs/${o}/admin/dashboard` },
  { label: 'billing', method: 'GET', path: (o) => `/orgs/${o}/billing/subscription` },
  { label: 'integrations', method: 'GET', path: (o) => `/orgs/${o}/integrations/credentials` },
  { label: 'members', method: 'GET', path: (o) => `/orgs/${o}/members` },
  { label: 'audit', method: 'GET', path: (o) => `/orgs/${o}/audit/events` },
  { label: 'analytics', method: 'GET', path: (o) => `/orgs/${o}/analytics/usage?preset=last7` },
  { label: 'files', method: 'GET', path: (o) => `/orgs/${o}/files` },
  { label: 'recordings', method: 'GET', path: (o) => `/orgs/${o}/recordings` },
  { label: 'consent', method: 'GET', path: (o) => `/orgs/${o}/consent-policies` },
  { label: 'notifications', method: 'GET', path: (o) => `/orgs/${o}/notifications/templates` },
  { label: 'attendance', method: 'GET', path: (o) => `/orgs/${o}/attendance` },
  { label: 'meetings', method: 'GET', path: (o) => `/orgs/${o}/meetings` },
  { label: 'branding', method: 'GET', path: (o) => `/orgs/${o}/admin/branding` },
  { label: 'matters', method: 'GET', path: (o) => `/orgs/${o}/matters` },
  { label: 'courses', method: 'GET', path: (o) => `/orgs/${o}/courses` },
  { label: 'interop', method: 'GET', path: (o) => `/orgs/${o}/interop/exports` },
  { label: 'booking', method: 'GET', path: (o) => `/orgs/${o}/booking/pages` },
  { label: 'clinical', method: 'GET', path: (o) => `/orgs/${o}/clinical-records` },
  { label: 'rights', method: 'GET', path: (o) => `/orgs/${o}/rights-requests` },
  { label: 'breach', method: 'GET', path: (o) => `/orgs/${o}/breach-incidents` },
  { label: 'legal', method: 'GET', path: (o) => `/orgs/${o}/legal-agreements` },
];

describe('tenant-isolation matrix (041, SC-002)', () => {
  let h: Harness;
  let orgA: TestOrg;
  let orgB: TestOrg;

  beforeAll(async () => {
    h = await createHarness();
    // Fresh orgs per run (dev Postgres is never reset — UNIQUE keys via randomUUID).
    [orgA, orgB] = await Promise.all([createOrgWithOwner(h), createOrgWithOwner(h)]);
  }, 60000);

  afterAll(async () => {
    await h.close();
  });

  it.each(ISOLATION_MATRIX.map((r) => [r.label, r] as const))(
    "%s: org A token on org B's path → 404 NOT_FOUND",
    async (_label, row) => {
      const res = await api(h, row.method, row.path(orgB.orgId), {
        token: orgA.owner.accessToken,
      });
      expect(res.status).toBe(404);
      expect(res.body['code']).toBe('NOT_FOUND');
    },
  );

  it.each(ISOLATION_MATRIX.map((r) => [r.label, r] as const))(
    "%s: positive control — org B token on its own path → 200 (matrix is not trivially-404)",
    async (_label, row) => {
      const res = await api(h, row.method, row.path(orgB.orgId), {
        token: orgB.owner.accessToken,
      });
      expect(res.status).toBe(200);
    },
  );
});
