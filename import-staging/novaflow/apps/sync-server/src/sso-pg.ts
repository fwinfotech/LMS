import type { Pool } from '@novaflow/database';
import { isRole, type Role } from '@novaflow/permissions';
import type { ReplayStore, SsoConnectionState, SsoDirectory } from '@novaflow/sso';

/** A persisted SSO connection row (config + secret are stored; secret never returned plaintext). */
export interface SsoConnectionRow {
  id: string;
  workspace_id: string;
  slug: string;
  kind: 'saml' | 'oidc';
  config: Record<string, unknown>;
  secret_enc: string | null;
  jit_enabled: boolean;
  default_role: string;
  enforced: boolean;
  status: string;
}

/** Pg-backed SSO directory (057, FR-003/FR-005): federated-identity → account → membership role. */
export class PgSsoDirectory implements SsoDirectory {
  constructor(private readonly pool: Pool) {}

  async findAccount(workspaceId: string, issuer: string, subject: string): Promise<string | null> {
    const { rows } = await this.pool.query<{ account_id: string }>(
      `SELECT account_id FROM federated_identities
       WHERE workspace_id = $1 AND issuer = $2 AND subject = $3 LIMIT 1`,
      [workspaceId, issuer, subject],
    );
    return rows[0]?.account_id ?? null;
  }

  async membershipRole(workspaceId: string, accountId: string): Promise<Role | null> {
    const { rows } = await this.pool.query<{ role: string }>(
      `SELECT role FROM workspace_members WHERE workspace_id = $1 AND account_id = $2 LIMIT 1`,
      [workspaceId, accountId],
    );
    const role = rows[0]?.role;
    return role && isRole(role) ? role : null;
  }

  async provision(input: {
    workspaceId: string;
    connectionId: string;
    issuer: string;
    subject: string;
    email: string;
    defaultRole: Role;
  }): Promise<string> {
    // Resolve-or-create the account by email.
    const existing = await this.pool.query<{ id: string }>(
      `SELECT id FROM accounts WHERE lower(email) = lower($1) AND deleted IS NULL LIMIT 1`,
      [input.email],
    );
    let accountId = existing.rows[0]?.id;
    if (!accountId) {
      const created = await this.pool.query<{ id: string }>(
        `INSERT INTO accounts (email) VALUES ($1) RETURNING id`,
        [input.email],
      );
      accountId = created.rows[0]!.id;
    }
    // Upsert the membership at the (capped) default role.
    await this.pool.query(
      `INSERT INTO workspace_members (workspace_id, account_id, role) VALUES ($1, $2, $3)
       ON CONFLICT (workspace_id, account_id) DO NOTHING`,
      [input.workspaceId, accountId, input.defaultRole],
    );
    // Link the federated identity (idempotent on the natural key).
    await this.pool.query(
      `INSERT INTO federated_identities (workspace_id, account_id, connection_id, issuer, subject)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (workspace_id, issuer, subject) DO NOTHING`,
      [input.workspaceId, accountId, input.connectionId, input.issuer, input.subject],
    );
    return accountId;
  }
}

/** Pg-backed assertion replay store (057, FR-002): the unique PK rejects a replayed assertion id. */
export class PgReplayStore implements ReplayStore {
  constructor(
    private readonly pool: Pool,
    private readonly workspaceId: string,
  ) {}

  async record(connectionId: string, assertionId: string, expiresAt: number): Promise<boolean> {
    // Best-effort TTL prune of expired ids so the table stays small.
    await this.pool.query(`DELETE FROM sso_assertion_replay WHERE expires < now()`);
    const { rowCount } = await this.pool.query(
      `INSERT INTO sso_assertion_replay (workspace_id, connection_id, assertion_id, expires)
       VALUES ($1, $2, $3, to_timestamp($4 / 1000.0))
       ON CONFLICT (workspace_id, connection_id, assertion_id) DO NOTHING`,
      [this.workspaceId, connectionId, assertionId, expiresAt],
    );
    return (rowCount ?? 0) === 1; // 1 ⇒ newly recorded (accept); 0 ⇒ already seen (replay → reject).
  }
}

/** Load a connection by (workspace, slug); maps the row to the framework-agnostic connection state. */
export async function loadSsoConnection(
  pool: Pool,
  workspaceId: string,
  slug: string,
): Promise<{ row: SsoConnectionRow; state: SsoConnectionState } | null> {
  const { rows } = await pool.query<SsoConnectionRow>(
    `SELECT id, workspace_id, slug, kind, config, secret_enc, jit_enabled, default_role, enforced, status
     FROM sso_connections WHERE workspace_id = $1 AND slug = $2 AND status = 'enabled' LIMIT 1`,
    [workspaceId, slug],
  );
  const row = rows[0];
  if (!row) return null;
  const defaultRole: Role = isRole(row.default_role) ? row.default_role : 'member';
  return {
    row,
    state: {
      id: row.id,
      workspaceId: row.workspace_id,
      jitEnabled: row.jit_enabled,
      defaultRole,
    },
  };
}
