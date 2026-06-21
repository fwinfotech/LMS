import { describe, expect, it } from 'vitest';

import { FakeAuditSink, FakeScimStore } from './fake-store';
import { type ScimUser, USER_SCHEMA } from './schema';
import { ScimUserService } from './users';

/**
 * SCIM-TENANT-SCOPE invariant (057, SC-005, Art. II): a SCIM service is bound to exactly one
 * workspace's store; it can never read or mutate another workspace. A token for workspace A literally
 * has no handle on workspace B's data — provisioning in A is invisible in B.
 */
describe('SCIM-TENANT-SCOPE invariant (SC-005)', () => {
  it('a User created via workspace A is not visible or mutable via workspace B', async () => {
    const storeA = new FakeScimStore('ws-A');
    const storeB = new FakeScimStore('ws-B');
    const svcA = new ScimUserService(storeA, new FakeAuditSink(), 'member');
    const svcB = new ScimUserService(storeB, new FakeAuditSink(), 'member');

    const body: ScimUser = { schemas: [USER_SCHEMA], userName: 'carol@example.com', externalId: 'ext-carol' };
    await svcA.create(body);

    // The same external id is unknown in workspace B's store (no cross-workspace read).
    await expect(svcB.get('ext-carol')).rejects.toMatchObject({ httpStatus: 404 });
    // B cannot deactivate A's user (no cross-workspace mutation).
    await expect(svcB.patch('ext-carol', {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
      Operations: [{ op: 'replace', path: 'active', value: false }],
    })).rejects.toMatchObject({ httpStatus: 404 });

    // A's user is untouched + still resolves in A.
    expect(storeA.resolvePrincipal('ext-carol')).not.toBeNull();
    expect(storeB.userCount()).toBe(0);
  });

  it('the service is structurally bound to its store workspace id', () => {
    const storeA = new FakeScimStore('ws-A');
    expect(storeA.workspaceId).toBe('ws-A');
  });
});
