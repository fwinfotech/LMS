import type { Role } from '@novaflow/permissions';

import { scimBadRequest, scimNotFound } from './errors';
import type { ProvisionedUser, ScimAuditSink, ScimStore } from './ports';
import {
  mapRole,
  parsePatch,
  primaryEmail,
  type ScimUser,
  toScimUser,
  userDisplayName,
  userExternalKey,
} from './schema';

/**
 * SCIM User lifecycle (057, FR-010/FR-012/FR-013/FR-014). Idempotent on the IdP external id; an
 * `active:false` PATCH deprovisions (membership-edge tombstone + session revoke); re-activation reuses
 * the same account. Every mutation is audited with the SCIM connection as actor (FR-015).
 */
export class ScimUserService {
  constructor(
    private readonly store: ScimStore,
    private readonly audit: ScimAuditSink,
    private readonly defaultRole: Role,
  ) {}

  private project(u: ProvisionedUser): ScimUser {
    return toScimUser({
      id: u.accountId,
      externalId: u.externalId,
      userName: u.userName,
      displayName: u.displayName,
      email: u.email,
      active: u.active,
    });
  }

  async create(body: ScimUser): Promise<ScimUser> {
    if (!body.userName) throw scimBadRequest('userName is required', 'invalidValue');
    const externalId = userExternalKey(body);
    const role = mapRole(body, this.defaultRole);
    const active = body.active ?? true;
    const user = await this.store.upsertUser({
      externalId,
      userName: body.userName,
      displayName: userDisplayName(body),
      email: primaryEmail(body) ?? null,
      role,
      active,
    });
    await this.audit.record({
      action: 'scim.user.create',
      target: user.accountId,
      payload: { externalId, active },
    });
    return this.project(user);
  }

  async get(externalId: string): Promise<ScimUser> {
    const user = await this.store.findUserByExternalId(externalId);
    if (!user) throw scimNotFound('User not found');
    return this.project(user);
  }

  /** PUT (replace): full-resource overwrite, idempotent on the external id. */
  async replace(externalId: string, body: ScimUser): Promise<ScimUser> {
    const existing = await this.store.findUserByExternalId(externalId);
    if (!existing) throw scimNotFound('User not found');
    const active = body.active ?? true;
    const user = await this.store.upsertUser({
      externalId,
      userName: body.userName ?? existing.userName,
      displayName: body.displayName ? userDisplayName(body) : existing.displayName,
      email: primaryEmail(body) ?? existing.email,
      role: existing.role,
      active,
    });
    if (existing.active && !active) await this.deprovision(externalId);
    await this.audit.record({ action: 'scim.user.replace', target: user.accountId, payload: { externalId, active } });
    return this.project(active ? user : { ...user, active: false });
  }

  /**
   * PATCH (partial): apply each op; the leaver case (`active:false`) deprovisions. Unknown attributes
   * are ignored per SCIM (never a 500). A `replace` with a top-level value object merges attributes.
   */
  async patch(externalId: string, body: unknown): Promise<ScimUser> {
    const existing = await this.store.findUserByExternalId(externalId);
    if (!existing) throw scimNotFound('User not found');
    const ops = parsePatch(body);

    let active = existing.active;
    let userName = existing.userName;
    let displayName = existing.displayName;
    const email = existing.email;

    for (const op of ops) {
      const verb = op.op.toLowerCase();
      if (verb === 'remove') continue; // v1: removing scalar attrs is a no-op (never a 500).
      const path = op.path?.toLowerCase();
      if (path === 'active') {
        active = toBool(op.value);
      } else if (path === 'username') {
        userName = String(op.value);
      } else if (path === 'displayname') {
        displayName = String(op.value);
      } else if (path === undefined && op.value && typeof op.value === 'object') {
        // No path ⇒ the value is an attribute bag (Azure-style). Apply recognized attrs; ignore others.
        const v = op.value as Record<string, unknown>;
        if ('active' in v) active = toBool(v['active']);
        if (typeof v['displayName'] === 'string') displayName = v['displayName'];
        if (typeof v['userName'] === 'string') userName = v['userName'];
      }
      // Any other path (e.g. an unknown attribute) is ignored per SCIM.
    }

    const wasActive = existing.active;
    const user = await this.store.upsertUser({
      externalId,
      userName,
      displayName,
      email,
      role: existing.role,
      active,
    });
    if (wasActive && !active) await this.deprovision(externalId);
    await this.audit.record({ action: 'scim.user.patch', target: user.accountId, payload: { externalId, active } });
    return this.project(active ? user : { ...user, active: false });
  }

  /** DELETE: SCIM delete deprovisions (we tombstone, never hard-delete — Art. V). */
  async remove(externalId: string): Promise<void> {
    const existing = await this.store.findUserByExternalId(externalId);
    if (!existing) throw scimNotFound('User not found');
    await this.deprovision(externalId);
  }

  private async deprovision(externalId: string): Promise<void> {
    const user = await this.store.deactivateUser(externalId);
    if (user) {
      await this.audit.record({
        action: 'scim.user.deactivate',
        target: user.accountId,
        payload: { externalId },
      });
    }
  }
}

function toBool(v: unknown): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') return v.toLowerCase() === 'true';
  return Boolean(v);
}
