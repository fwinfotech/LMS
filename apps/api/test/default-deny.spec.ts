/**
 * T030 — Foundational default-deny suite (research R8, US2-AS5): a route
 * registered WITHOUT permission metadata is refused 403 + audited; @Public
 * routes stay reachable; org routes without membership → 403; a foreign
 * :orgId → 404.
 */
import { Controller, Get, Module } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { OrgScoped } from '../src/rbac/org-scoped.decorator.js';
import { RequirePermission } from '../src/rbac/require-permission.decorator.js';
import {
  api,
  createAccount,
  createHarness,
  createOrgWithOwner,
  findAuditEvents,
  type Harness,
} from './helpers.js';

/** A handler someone forgot to annotate — must be unreachable by default. */
@Controller('probe')
class ProbeController {
  @Get('unannotated')
  unannotated(): { leaked: boolean } {
    return { leaked: true };
  }

  @OrgScoped()
  @RequirePermission('member:read')
  @Get('org/:orgId')
  orgScoped(): { ok: boolean } {
    return { ok: true };
  }
}

@Module({ controllers: [ProbeController] })
class ProbeModule {}

describe('default-deny guard chain (T030)', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await createHarness([ProbeModule]);
  });

  afterAll(async () => {
    await h.close();
  });

  it('a route without permission metadata → 403 PERMISSION_DENIED + access.denied audit', async () => {
    const actor = await createAccount(h);
    const response = await api(h, 'GET', '/probe/unannotated', {
      token: actor.accessToken,
    });
    expect(response.status).toBe(403);
    expect(response.body['code']).toBe('PERMISSION_DENIED');
    expect(response.body['correlationId']).toBeTypeOf('string');

    const denials = await findAuditEvents(h, {
      action: 'access.denied',
      actorAccountId: actor.accountId,
    });
    expect(denials.length).toBeGreaterThan(0);
    const newValue = denials[0]?.newValue as Record<string, unknown>;
    expect(newValue['reason']).toBe('no_permission_metadata');
  });

  it('unauthenticated requests to protected routes → 401', async () => {
    expect((await api(h, 'GET', '/probe/unannotated')).status).toBe(401);
    expect((await api(h, 'GET', '/me')).status).toBe(401);
  });

  it('@Public routes stay reachable unauthenticated', async () => {
    expect((await api(h, 'GET', '/health')).status).toBe(200);
    const preview = await api(h, 'GET', '/invitations/unknown-token');
    expect(preview.status).toBe(404); // public route reached, token unknown
  });

  it('org route without any membership → 403 NOT_IN_ORGANIZATION (audited)', async () => {
    const orgless = await createAccount(h);
    const org = await createOrgWithOwner(h);
    const response = await api(h, 'GET', `/probe/org/${org.orgId}`, {
      token: orgless.accessToken,
    });
    expect(response.status).toBe(403);
    expect(response.body['code']).toBe('NOT_IN_ORGANIZATION');

    const denials = await findAuditEvents(h, {
      action: 'access.denied',
      actorAccountId: orgless.accountId,
    });
    expect(denials.length).toBeGreaterThan(0);
  });

  it('a foreign :orgId → 404 (indistinguishable from nonexistent — FR-010)', async () => {
    const orgA = await createOrgWithOwner(h);
    const orgB = await createOrgWithOwner(h);

    const foreign = await api(h, 'GET', `/probe/org/${orgB.orgId}`, {
      token: orgA.owner.accessToken,
    });
    expect(foreign.status).toBe(404);
    expect(foreign.body['code']).toBe('NOT_FOUND');

    const nonexistent = await api(
      h,
      'GET',
      `/probe/org/00000000-0000-4000-8000-000000000000`,
      { token: orgA.owner.accessToken },
    );
    expect(nonexistent.status).toBe(404);
    expect(nonexistent.body['code']).toBe('NOT_FOUND');
    // Same envelope shape — existence cannot be probed.
    expect(Object.keys(foreign.body).sort()).toEqual(
      Object.keys(nonexistent.body).sort(),
    );
  });
});
