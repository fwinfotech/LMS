import { atLeast, type Role } from '@novaflow/permissions';

import { SsoError } from './errors';
import type { ReplayStore, SsoDirectory, ValidatedIdentity } from './ports';

/** A resolved SSO principal SEED — the inputs the sync-server turns into a session/Principal. */
export interface SsoPrincipalSeed {
  accountId: string;
  workspaceId: string;
  /** ALWAYS the `workspace_members` role — never an IdP claim (FR-004, SC-002). */
  role: Role;
}

export interface SsoConnectionState {
  id: string;
  workspaceId: string;
  jitEnabled: boolean;
  /** The role JIT-provisioned joiners get — capped at `workspace_members` (never above, SC-002). */
  defaultRole: Role;
}

/**
 * Turn a {@link ValidatedIdentity} into an {@link SsoPrincipalSeed} (057, FR-003/FR-004/FR-005).
 *
 * INVARIANTS (the SSO-bounds invariant, SC-002):
 *  - The resolved role is read from `workspace_members` via the {@link SsoDirectory}, NEVER from IdP
 *    claims. An IdP "role" claim cannot elevate anything.
 *  - Resolution is bound to ONE workspace — the connection's workspace. An identity can never resolve a
 *    principal across a workspace boundary (Art. II).
 *  - A replayed assertion (same assertion id) mints no second session: the {@link ReplayStore} rejects
 *    the second presentation.
 *  - No membership ⇒ refused, UNLESS the connection has JIT explicitly enabled (then a membership is
 *    created at the connection's default role and the role is read back from membership).
 *  - Even a JIT default role is capped at the `workspace_members` tier — a connection can never seed a
 *    role above member through SSO.
 */
export class SsoCredentialResolver {
  constructor(
    private readonly directory: SsoDirectory,
    private readonly replay: ReplayStore,
  ) {}

  async resolve(identity: ValidatedIdentity, conn: SsoConnectionState): Promise<SsoPrincipalSeed> {
    // Replay defence first: a replayed assertion id is rejected before any account work (FR-002).
    const fresh = await this.replay.record(conn.id, identity.assertionId, identity.expiresAt);
    if (!fresh) throw new SsoError('replayed', 'SSO assertion has already been used');

    const workspaceId = conn.workspaceId; // bound to the connection's workspace, never client input.

    let accountId = await this.directory.findAccount(workspaceId, identity.issuer, identity.subject);

    if (!accountId) {
      if (!conn.jitEnabled) {
        // An IdP login cannot create access where SCIM/admin has granted none (FR-005).
        throw new SsoError('no_membership', 'No membership for this identity (JIT provisioning is off)');
      }
      if (!identity.email) throw new SsoError('no_membership', 'JIT provisioning requires an email claim');
      accountId = await this.directory.provision({
        workspaceId,
        connectionId: conn.id,
        issuer: identity.issuer,
        subject: identity.subject,
        email: identity.email,
        defaultRole: cappedRole(conn.defaultRole),
      });
    }

    // Role ALWAYS from membership (FR-004, SC-002). The resolved role is EXACTLY the stored membership
    // role — never elevated by any IdP claim. (A legitimately-admin member keeps their admin role,
    // because that role was set by an admin through the member-management path, not by SSO.)
    const role = await this.directory.membershipRole(workspaceId, accountId);
    if (!role) throw new SsoError('no_membership', 'Identity maps to no workspace membership');

    return { accountId, workspaceId, role };
  }
}

/**
 * Cap a JIT-provisioning default role at the `workspace_members` (member) tier (SC-002): a connection
 * can never auto-provision an admin/owner through SSO. This applies ONLY to the JIT default at account
 * creation — a pre-existing membership role is read back unchanged (it was set by an admin, not SSO).
 */
export function cappedRole(role: Role): Role {
  return atLeast(role, 'org_admin') ? 'member' : role;
}
