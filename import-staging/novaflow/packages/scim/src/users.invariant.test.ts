import { describe, expect, it } from 'vitest';

import { FakeAuditSink, FakeScimStore } from './fake-store';
import type { ScimUser } from './schema';
import { USER_SCHEMA } from './schema';
import { ScimUserService } from './users';

/**
 * SCIM-DEPROVISION invariant (057, SC-003): a SCIM `active:false` deactivation tombstones the
 * membership edge + revokes sessions, so the user resolves NO principal on their next request, while
 * their audit history stays intact (we audit the deactivation, never delete prior events).
 */
const user = (over: Partial<ScimUser> = {}): ScimUser => ({
  schemas: [USER_SCHEMA],
  userName: 'alice@example.com',
  externalId: 'ext-alice',
  active: true,
  emails: [{ value: 'alice@example.com', primary: true }],
  ...over,
});

describe('SCIM-DEPROVISION invariant (SC-003)', () => {
  it('active:false tombstones membership + revokes sessions; user resolves no principal next request', async () => {
    const store = new FakeScimStore('ws-A');
    const audit = new FakeAuditSink();
    const svc = new ScimUserService(store, audit, 'member');

    const created = await svc.create(user());
    expect(created.active).toBe(true);
    // Before deactivation, the user resolves a principal.
    expect(store.resolvePrincipal('ext-alice')).not.toBeNull();

    await svc.patch('ext-alice', {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
      Operations: [{ op: 'replace', path: 'active', value: false }],
    });

    // Deprovisioned: no principal resolves on the next request (SC-003).
    expect(store.resolvePrincipal('ext-alice')).toBeNull();
    // Sessions were revoked as part of deprovision.
    expect(store.sessionsRevoked).toContain(created.id);
    // Audit history is intact: we have create + patch + deactivate events, none removed.
    expect(audit.events.map((e) => e.action)).toEqual(
      expect.arrayContaining(['scim.user.create', 'scim.user.patch', 'scim.user.deactivate']),
    );
  });

  it('re-activating a deprovisioned user reuses the SAME account (no orphaned duplicate, FR-014)', async () => {
    const store = new FakeScimStore('ws-A');
    const svc = new ScimUserService(store, new FakeAuditSink(), 'member');
    const created = await svc.create(user());
    await svc.patch('ext-alice', {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
      Operations: [{ op: 'replace', path: 'active', value: false }],
    });
    const reactivated = await svc.patch('ext-alice', {
      schemas: ['urn:ietf:params:scim:api:messages:2.0:PatchOp'],
      Operations: [{ op: 'replace', path: 'active', value: true }],
    });
    expect(reactivated.id).toBe(created.id); // same account
    expect(store.userCount()).toBe(1);
    expect(store.resolvePrincipal('ext-alice')).not.toBeNull();
  });
});
