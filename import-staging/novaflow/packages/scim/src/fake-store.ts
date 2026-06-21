import type { Role } from '@novaflow/permissions';

import type { ProvisionedGroup, ProvisionedUser, ScimAuditSink, ScimStore } from './ports';

/**
 * In-memory {@link ScimStore} for unit/invariant tests. Each instance is bound to ONE workspace, so a
 * token for workspace A literally cannot reach workspace B's store (mirrors the pg adapter's Art. II
 * scoping). `sessionsRevoked` records the deprovision side effect so the deactivation invariant can
 * assert it.
 */
export class FakeScimStore implements ScimStore {
  private readonly users = new Map<string, ProvisionedUser>();
  private readonly groups = new Map<string, ProvisionedGroup & { id: string }>();
  readonly sessionsRevoked: string[] = [];
  private seq = 0;

  constructor(readonly workspaceId: string) {}

  async findUserByExternalId(externalId: string): Promise<ProvisionedUser | null> {
    return this.users.get(externalId) ?? null;
  }

  async upsertUser(input: {
    externalId: string;
    userName: string;
    displayName: string;
    email: string | null;
    role: Role;
    active: boolean;
  }): Promise<ProvisionedUser> {
    const existing = this.users.get(input.externalId);
    const accountId = existing?.accountId ?? `acct-${(this.seq += 1)}`;
    const user: ProvisionedUser = {
      accountId,
      externalId: input.externalId,
      userName: input.userName,
      displayName: input.displayName,
      email: input.email,
      role: input.role,
      active: input.active,
    };
    this.users.set(input.externalId, user);
    return user;
  }

  async deactivateUser(externalId: string): Promise<ProvisionedUser | null> {
    const u = this.users.get(externalId);
    if (!u) return null;
    const updated = { ...u, active: false };
    this.users.set(externalId, updated);
    this.sessionsRevoked.push(u.accountId); // tombstone membership + revoke sessions side effect.
    return updated;
  }

  async findGroupByExternalId(externalId: string): Promise<ProvisionedGroup | null> {
    return this.groups.get(externalId) ?? null;
  }

  async upsertGroup(input: { externalId: string; displayName: string }): Promise<ProvisionedGroup> {
    const existing = this.groups.get(input.externalId);
    const nodeId = existing?.nodeId ?? `group-${(this.seq += 1)}`;
    const group = {
      id: nodeId,
      nodeId,
      externalId: input.externalId,
      displayName: input.displayName,
      memberAccountIds: existing?.memberAccountIds ?? [],
    };
    this.groups.set(input.externalId, group);
    return group;
  }

  async addGroupMember(groupNodeId: string, memberAccountId: string): Promise<void> {
    for (const g of this.groups.values()) {
      if (g.nodeId === groupNodeId && !g.memberAccountIds.includes(memberAccountId)) {
        g.memberAccountIds.push(memberAccountId);
      }
    }
  }

  async removeGroupMember(groupNodeId: string, memberAccountId: string): Promise<void> {
    for (const g of this.groups.values()) {
      if (g.nodeId === groupNodeId) {
        g.memberAccountIds = g.memberAccountIds.filter((id) => id !== memberAccountId);
      }
    }
  }

  async removeGroup(externalId: string): Promise<ProvisionedGroup | null> {
    const g = this.groups.get(externalId);
    if (!g) return null;
    g.memberAccountIds = [];
    return g;
  }

  /** Resolve a principal as the pg adapter would: a deactivated user resolves to null. */
  resolvePrincipal(externalId: string): { accountId: string } | null {
    const u = this.users.get(externalId);
    return u && u.active ? { accountId: u.accountId } : null;
  }

  userCount(): number {
    return this.users.size;
  }
}

/** A recording audit sink for tests. */
export class FakeAuditSink implements ScimAuditSink {
  readonly events: Array<{ action: string; target: string; payload?: Record<string, unknown> }> = [];
  async record(event: { action: string; target: string; payload?: Record<string, unknown> }): Promise<void> {
    this.events.push(event);
  }
}
