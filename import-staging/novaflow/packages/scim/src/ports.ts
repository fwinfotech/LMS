import type { Role } from '@novaflow/permissions';

/** A provisioned account + its workspace membership state, as the store sees it. */
export interface ProvisionedUser {
  accountId: string;
  externalId: string;
  userName: string;
  displayName: string;
  email: string | null;
  role: Role;
  /** false ⇒ deprovisioned (membership-edge tombstoned, sessions revoked). */
  active: boolean;
}

export interface ProvisionedGroup {
  nodeId: string;
  externalId: string;
  displayName: string;
  memberAccountIds: string[];
}

/**
 * Port (Art. X): the workspace-scoped provisioning store the SCIM service writes through. Every method
 * is implicitly bound to ONE workspace (the token's workspace, FR-009/Art. II) — the implementation
 * carries the workspace id, so the service can never name another workspace. The pg adapter lives in
 * the sync-server; tests use an in-memory fake.
 */
export interface ScimStore {
  /** The workspace this store (and the resolving token) is bound to. */
  readonly workspaceId: string;

  // --- Users ---
  findUserByExternalId(externalId: string): Promise<ProvisionedUser | null>;
  /**
   * Idempotent create-or-link: resolve-or-create an account by email, link the SCIM external id, and
   * upsert a `workspace_members` membership at `role` — a retried create with the same external id
   * yields exactly one account+membership (FR-013/SC-004). Re-activating a tombstoned user reuses the
   * same account (FR-014).
   */
  upsertUser(input: {
    externalId: string;
    userName: string;
    displayName: string;
    email: string | null;
    role: Role;
    active: boolean;
  }): Promise<ProvisionedUser>;
  /** Deactivate (deprovision): tombstone the membership edge, revoke sessions; account row stays. */
  deactivateUser(externalId: string): Promise<ProvisionedUser | null>;

  // --- Groups ---
  findGroupByExternalId(externalId: string): Promise<ProvisionedGroup | null>;
  /** Idempotent create-or-match a group/team node by external id (never clobber a same-named manual team). */
  upsertGroup(input: { externalId: string; displayName: string }): Promise<ProvisionedGroup>;
  /** Add a member: create a `membership` edge (idempotent — exactly one live edge per member). */
  addGroupMember(groupNodeId: string, memberAccountId: string): Promise<void>;
  /** Remove a member: tombstone the `membership` edge. */
  removeGroupMember(groupNodeId: string, memberAccountId: string): Promise<void>;
  /** Tombstone every membership edge for the group (group deactivation/delete). */
  removeGroup(externalId: string): Promise<ProvisionedGroup | null>;
}

/** Audit sink for SCIM events (FR-015): the SCIM connection is the recorded actor. */
export interface ScimAuditSink {
  record(event: { action: string; target: string; payload?: Record<string, unknown> }): Promise<void>;
}
