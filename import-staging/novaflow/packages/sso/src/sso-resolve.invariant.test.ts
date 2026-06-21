import type { Role } from '@novaflow/permissions';
import { describe, expect, it } from 'vitest';

import { SsoError } from './errors';
import type { ReplayStore, SsoDirectory, ValidatedIdentity } from './ports';
import { type SsoConnectionState, SsoCredentialResolver } from './resolve';

/**
 * Named SSO-bounds invariant, part 1 (057, SC-002): an SSO assertion can never resolve a role above the
 * one stored in `workspace_members`, never resolve a principal across a workspace boundary, and a
 * replayed assertion mints no second session.
 */

class FakeReplay implements ReplayStore {
  private readonly seen = new Set<string>();
  async record(connectionId: string, assertionId: string): Promise<boolean> {
    const key = `${connectionId}|${assertionId}`;
    if (this.seen.has(key)) return false;
    this.seen.add(key);
    return true;
  }
}

class FakeDirectory implements SsoDirectory {
  // (workspaceId|issuer|subject) -> accountId
  links = new Map<string, string>();
  // (workspaceId|accountId) -> role
  roles = new Map<string, Role>();
  provisioned: Array<{ workspaceId: string; defaultRole: Role }> = [];

  async findAccount(workspaceId: string, issuer: string, subject: string): Promise<string | null> {
    return this.links.get(`${workspaceId}|${issuer}|${subject}`) ?? null;
  }
  async membershipRole(workspaceId: string, accountId: string): Promise<Role | null> {
    return this.roles.get(`${workspaceId}|${accountId}`) ?? null;
  }
  async provision(input: {
    workspaceId: string;
    connectionId: string;
    issuer: string;
    subject: string;
    email: string;
    defaultRole: Role;
  }): Promise<string> {
    const accountId = `acct-${input.subject}`;
    this.links.set(`${input.workspaceId}|${input.issuer}|${input.subject}`, accountId);
    this.roles.set(`${input.workspaceId}|${accountId}`, input.defaultRole);
    this.provisioned.push({ workspaceId: input.workspaceId, defaultRole: input.defaultRole });
    return accountId;
  }
}

const identity = (over: Partial<ValidatedIdentity> = {}): ValidatedIdentity => ({
  issuer: 'https://idp',
  subject: 'sub-1',
  assertionId: 'a-1',
  email: 'a@example.com',
  expiresAt: Date.now() + 60_000,
  claims: {},
  ...over,
});

const conn = (over: Partial<SsoConnectionState> = {}): SsoConnectionState => ({
  id: 'conn-A',
  workspaceId: 'ws-A',
  jitEnabled: false,
  defaultRole: 'member',
  ...over,
});

describe('SSO-BOUNDS invariant (part 1): role/workspace/replay (SC-002)', () => {
  it('resolves the role from membership EXACTLY — an IdP role claim cannot elevate it', async () => {
    const dir = new FakeDirectory();
    dir.links.set('ws-A|https://idp|sub-1', 'acct-1');
    dir.roles.set('ws-A|acct-1', 'member');
    const r = new SsoCredentialResolver(dir, new FakeReplay());
    // The assertion screams "org_owner" via a claim — it is ignored; membership says member.
    const seed = await r.resolve(identity({ claims: { role: 'org_owner', groups: ['admins'] } }), conn());
    expect(seed.role).toBe('member');
    expect(seed.accountId).toBe('acct-1');
    expect(seed.workspaceId).toBe('ws-A');
  });

  it('never resolves a principal across a workspace boundary (bound to the connection workspace)', async () => {
    const dir = new FakeDirectory();
    // The identity is linked + a member ONLY in ws-B, but the connection is for ws-A.
    dir.links.set('ws-B|https://idp|sub-1', 'acct-1');
    dir.roles.set('ws-B|acct-1', 'org_owner');
    const r = new SsoCredentialResolver(dir, new FakeReplay());
    await expect(r.resolve(identity(), conn({ workspaceId: 'ws-A' }))).rejects.toMatchObject({
      reason: 'no_membership',
    });
  });

  it('a replayed assertion mints no second session (same assertion id rejected)', async () => {
    const dir = new FakeDirectory();
    dir.links.set('ws-A|https://idp|sub-1', 'acct-1');
    dir.roles.set('ws-A|acct-1', 'member');
    const replay = new FakeReplay();
    const r = new SsoCredentialResolver(dir, replay);
    await expect(r.resolve(identity({ assertionId: 'replay-1' }), conn())).resolves.toBeTruthy();
    await expect(r.resolve(identity({ assertionId: 'replay-1' }), conn())).rejects.toMatchObject({
      reason: 'replayed',
    });
  });

  it('refuses an identity with no membership when JIT is OFF (SSO cannot create access)', async () => {
    const dir = new FakeDirectory();
    const r = new SsoCredentialResolver(dir, new FakeReplay());
    await expect(r.resolve(identity(), conn({ jitEnabled: false }))).rejects.toBeInstanceOf(SsoError);
  });

  it('JIT, when enabled, provisions at a role CAPPED at member — never admin/owner', async () => {
    const dir = new FakeDirectory();
    const r = new SsoCredentialResolver(dir, new FakeReplay());
    // Even a connection misconfigured with defaultRole org_owner can only seed member via SSO.
    const seed = await r.resolve(identity(), conn({ jitEnabled: true, defaultRole: 'org_owner' }));
    expect(seed.role).toBe('member');
    expect(dir.provisioned[0]!.defaultRole).toBe('member');
  });
});
