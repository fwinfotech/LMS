import type { Pool } from '@novaflow/database';
import type { Role } from '@novaflow/permissions';
import type { ProvisionedGroup, ProvisionedUser, ScimStore } from '@novaflow/scim';

/**
 * Pg-backed {@link ScimStore} (057 US2), bound to ONE workspace (the token's workspace, Art. II). SCIM
 * Users map to `workspace_members` rows (the external id is stored on the account or membership);
 * Groups are graph `nodes` (type 'Team'); membership is a `membership` self-edge on the group node
 * carrying the member account id in properties.actor (the same pattern as reactions/shares, since
 * accounts are not nodes). Deprovision tombstones the membership edge + revokes sessions.
 */
export class PgScimStore implements ScimStore {
  constructor(
    readonly workspaceId: string,
    private readonly pool: Pool,
  ) {}

  // --- Users ---
  // The SCIM external id is persisted in a dedicated mapping carried on the account display + a
  // membership marker. We model the binding as an `ApiKey`-style lookup: a `scim_user` node holds the
  // (externalId → accountId) link so re-provisioning reuses the same account (FR-014).
  async findUserByExternalId(externalId: string): Promise<ProvisionedUser | null> {
    const { rows } = await this.pool.query<{
      account_id: string;
      props: Record<string, unknown>;
    }>(
      `SELECT properties->>'accountId' AS account_id, properties AS props
       FROM nodes WHERE workspace_id = $1 AND type = 'scim_user'
         AND deleted IS NULL AND properties->>'externalId' = $2 LIMIT 1`,
      [this.workspaceId, externalId],
    );
    const row = rows[0];
    if (!row?.account_id) return null;
    const member = await this.pool.query<{ role: string }>(
      `SELECT role FROM workspace_members WHERE workspace_id = $1 AND account_id = $2 LIMIT 1`,
      [this.workspaceId, row.account_id],
    );
    const props = row.props;
    return {
      accountId: row.account_id,
      externalId,
      userName: String(props['userName'] ?? ''),
      displayName: String(props['displayName'] ?? ''),
      email: (props['email'] as string | null) ?? null,
      role: ((member.rows[0]?.role as Role) ?? 'member'),
      active: Boolean(props['active']) && member.rows.length > 0,
    };
  }

  async upsertUser(input: {
    externalId: string;
    userName: string;
    displayName: string;
    email: string | null;
    role: Role;
    active: boolean;
  }): Promise<ProvisionedUser> {
    // Resolve-or-create the account (by email when present, else by the existing scim_user link).
    const existing = await this.findUserByExternalId(input.externalId);
    let accountId = existing?.accountId;
    if (!accountId && input.email) {
      const acct = await this.pool.query<{ id: string }>(
        `SELECT id FROM accounts WHERE lower(email) = lower($1) AND deleted IS NULL LIMIT 1`,
        [input.email],
      );
      accountId = acct.rows[0]?.id;
    }
    if (!accountId) {
      const created = await this.pool.query<{ id: string }>(
        `INSERT INTO accounts (email, display_name) VALUES ($1, $2) RETURNING id`,
        [input.email ?? `${input.externalId}@scim.local`, input.displayName],
      );
      accountId = created.rows[0]!.id;
    }

    // Upsert the scim_user link node (idempotent on externalId).
    const linkProps = {
      externalId: input.externalId,
      accountId,
      userName: input.userName,
      displayName: input.displayName,
      email: input.email,
      active: input.active,
    };
    if (existing) {
      await this.pool.query(
        `UPDATE nodes SET properties = $3::jsonb, updated = now()
         WHERE workspace_id = $1 AND type = 'scim_user' AND properties->>'externalId' = $2 AND deleted IS NULL`,
        [this.workspaceId, input.externalId, JSON.stringify(linkProps)],
      );
    } else {
      await this.pool.query(
        `INSERT INTO nodes (workspace_id, type, properties) VALUES ($1, 'scim_user', $2::jsonb)`,
        [this.workspaceId, JSON.stringify(linkProps)],
      );
    }

    // Membership reflects the active state (FR-010/FR-012).
    if (input.active) {
      await this.pool.query(
        `INSERT INTO workspace_members (workspace_id, account_id, role) VALUES ($1, $2, $3)
         ON CONFLICT (workspace_id, account_id) DO UPDATE SET role = EXCLUDED.role`,
        [this.workspaceId, accountId, input.role],
      );
    }
    return {
      accountId,
      externalId: input.externalId,
      userName: input.userName,
      displayName: input.displayName,
      email: input.email,
      role: input.role,
      active: input.active,
    };
  }

  async deactivateUser(externalId: string): Promise<ProvisionedUser | null> {
    const user = await this.findUserByExternalId(externalId);
    if (!user) return null;
    // Tombstone the membership (soft-delete, not hard) + revoke sessions (FR-012). The membership row is
    // removed so no principal resolves; the account + audit history stay intact.
    await this.pool.query(`DELETE FROM workspace_members WHERE workspace_id = $1 AND account_id = $2`, [
      this.workspaceId,
      user.accountId,
    ]);
    await this.pool.query(`UPDATE sessions SET revoked = true WHERE account_id = $1`, [user.accountId]);
    // Flip the link node's active flag.
    await this.pool.query(
      `UPDATE nodes SET properties = jsonb_set(properties, '{active}', 'false'::jsonb), updated = now()
       WHERE workspace_id = $1 AND type = 'scim_user' AND properties->>'externalId' = $2 AND deleted IS NULL`,
      [this.workspaceId, externalId],
    );
    // Tombstone group membership edges for this account.
    await this.pool.query(
      `UPDATE edges SET deleted = now()
       WHERE workspace_id = $1 AND type = 'membership' AND properties->>'actor' = $2 AND deleted IS NULL`,
      [this.workspaceId, user.accountId],
    );
    return { ...user, active: false };
  }

  // --- Groups ---
  async findGroupByExternalId(externalId: string): Promise<ProvisionedGroup | null> {
    const { rows } = await this.pool.query<{ id: string; props: Record<string, unknown> }>(
      `SELECT id, properties AS props FROM nodes
       WHERE workspace_id = $1 AND type = 'Team' AND deleted IS NULL AND properties->>'externalId' = $2 LIMIT 1`,
      [this.workspaceId, externalId],
    );
    const row = rows[0];
    if (!row) return null;
    const members = await this.pool.query<{ actor: string }>(
      `SELECT properties->>'actor' AS actor FROM edges
       WHERE workspace_id = $1 AND type = 'membership' AND to_id = $2 AND deleted IS NULL`,
      [this.workspaceId, row.id],
    );
    return {
      nodeId: row.id,
      externalId,
      displayName: String(row.props['displayName'] ?? row.props['name'] ?? ''),
      memberAccountIds: members.rows.map((r) => r.actor).filter(Boolean),
    };
  }

  async upsertGroup(input: { externalId: string; displayName: string }): Promise<ProvisionedGroup> {
    const existing = await this.findGroupByExternalId(input.externalId);
    if (existing) {
      await this.pool.query(
        `UPDATE nodes SET properties = jsonb_set(properties, '{displayName}', to_jsonb($3::text)), updated = now()
         WHERE workspace_id = $1 AND id = $2`,
        [this.workspaceId, existing.nodeId, input.displayName],
      );
      return { ...existing, displayName: input.displayName };
    }
    const created = await this.pool.query<{ id: string }>(
      `INSERT INTO nodes (workspace_id, type, properties)
       VALUES ($1, 'Team', $2::jsonb) RETURNING id`,
      [this.workspaceId, JSON.stringify({ name: input.displayName, displayName: input.displayName, externalId: input.externalId })],
    );
    return { nodeId: created.rows[0]!.id, externalId: input.externalId, displayName: input.displayName, memberAccountIds: [] };
  }

  async addGroupMember(groupNodeId: string, memberAccountId: string): Promise<void> {
    // Idempotent: one live membership edge per (group, member). The edge is a self-edge on the group
    // node carrying the member account id in properties.actor (accounts are not nodes).
    const existing = await this.pool.query<{ id: string }>(
      `SELECT id FROM edges WHERE workspace_id = $1 AND type = 'membership' AND to_id = $2
         AND properties->>'actor' = $3 AND deleted IS NULL LIMIT 1`,
      [this.workspaceId, groupNodeId, memberAccountId],
    );
    if (existing.rows[0]) return;
    await this.pool.query(
      `INSERT INTO edges (workspace_id, from_id, to_id, type, properties)
       VALUES ($1, $2, $2, 'membership', $3::jsonb)`,
      [this.workspaceId, groupNodeId, JSON.stringify({ actor: memberAccountId })],
    );
  }

  async removeGroupMember(groupNodeId: string, memberAccountId: string): Promise<void> {
    await this.pool.query(
      `UPDATE edges SET deleted = now()
       WHERE workspace_id = $1 AND type = 'membership' AND to_id = $2
         AND properties->>'actor' = $3 AND deleted IS NULL`,
      [this.workspaceId, groupNodeId, memberAccountId],
    );
  }

  async removeGroup(externalId: string): Promise<ProvisionedGroup | null> {
    const group = await this.findGroupByExternalId(externalId);
    if (!group) return null;
    await this.pool.query(
      `UPDATE edges SET deleted = now()
       WHERE workspace_id = $1 AND type = 'membership' AND to_id = $2 AND deleted IS NULL`,
      [this.workspaceId, group.nodeId],
    );
    return { ...group, memberAccountIds: [] };
  }
}
