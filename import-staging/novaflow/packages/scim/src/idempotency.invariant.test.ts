import { describe, expect, it } from 'vitest';

import { FakeAuditSink, FakeScimStore } from './fake-store';
import { ScimGroupService } from './groups';
import { GROUP_SCHEMA, type ScimGroup, type ScimUser, USER_SCHEMA } from './schema';
import { ScimUserService } from './users';

/**
 * SCIM-IDEMPOTENCY invariant (057, SC-004, Art. VI): replaying the same create on the same external id
 * yields EXACTLY one account / membership / group node / membership edge — 0 duplicates.
 */
describe('SCIM-IDEMPOTENCY invariant (SC-004)', () => {
  it('a replayed User create on the same external id yields exactly one account', async () => {
    const store = new FakeScimStore('ws-A');
    const svc = new ScimUserService(store, new FakeAuditSink(), 'member');
    const body: ScimUser = { schemas: [USER_SCHEMA], userName: 'bob@example.com', externalId: 'ext-bob' };
    const a = await svc.create(body);
    const b = await svc.create(body); // retry
    const c = await svc.create(body); // retry again
    expect(a.id).toBe(b.id);
    expect(b.id).toBe(c.id);
    expect(store.userCount()).toBe(1);
  });

  it('a replayed Group create + member-add yields one group node and one membership edge', async () => {
    const store = new FakeScimStore('ws-A');
    const svc = new ScimGroupService(store, new FakeAuditSink());
    const body: ScimGroup = {
      schemas: [GROUP_SCHEMA],
      displayName: 'Engineers',
      externalId: 'ext-eng',
      members: [{ value: 'acct-1' }],
    };
    const g1 = await svc.create(body);
    const g2 = await svc.create(body); // retry the whole create
    expect(g1.id).toBe(g2.id);

    // Replay the same member add via PATCH twice.
    const patch = {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
      Operations: [{ op: 'add', path: 'members', value: [{ value: 'acct-1' }] }],
    };
    await svc.patch('ext-eng', patch);
    const after = await svc.patch('ext-eng', patch);
    // Exactly one group node + exactly one membership for acct-1 (no duplicates).
    expect(after.members?.filter((m) => m.value === 'acct-1')).toHaveLength(1);
    const group = await store.findGroupByExternalId('ext-eng');
    expect(group!.memberAccountIds).toEqual(['acct-1']);
  });
});
