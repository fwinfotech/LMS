import type { Pool } from '@repo/novaflow-database';

import type { Member, MembershipRepository } from './membership-repo';
import { isRole, type Role } from './roles';

interface MemberRow {
  account_id: string;
  workspace_id: string;
  role: string;
}

/**
 * Reads the `workspace_members` table — the source of truth for role (US2, FR-009). Server-only:
 * this file imports `@repo/novaflow-database` (pg) and is exported from the `@repo/permissions/pg`
 * subpath so the browser-safe barrel (`index.ts`) never pulls in pg.
 *
 * An unknown stored role string degrades to the least-privileged `guest` rather than throwing, so a
 * corrupt row can never silently widen access.
 */
export class PgMembershipRepository implements MembershipRepository {
  constructor(private readonly pool: Pool) {}

  async getRole(workspaceId: string, accountId: string): Promise<Role | null> {
    const { rows } = await this.pool.query<{ role: string }>(
      `SELECT role FROM workspace_members WHERE workspace_id = $1 AND account_id = $2`,
      [workspaceId, accountId],
    );
    const row = rows[0];
    if (!row) return null;
    return isRole(row.role) ? row.role : 'guest';
  }

  async listMembers(workspaceId: string): Promise<Member[]> {
    const { rows } = await this.pool.query<MemberRow>(
      `SELECT account_id, workspace_id, role FROM workspace_members
       WHERE workspace_id = $1 ORDER BY created ASC`,
      [workspaceId],
    );
    return rows.map((r) => ({
      accountId: r.account_id,
      workspaceId: r.workspace_id,
      role: isRole(r.role) ? r.role : 'guest',
    }));
  }
}
