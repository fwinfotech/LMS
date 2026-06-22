import { scimBadRequest, scimNotFound } from './errors';
import type { ProvisionedGroup, ScimAuditSink, ScimStore } from './ports';
import { groupExternalKey, parsePatch, type ScimGroup, type ScimPatchOp, toScimGroup } from './schema';

/**
 * SCIM Group lifecycle (057, FR-011). A Group is a group/team NODE (Art. I — 056's grant target);
 * members are `membership` EDGES from each member to the group node. Add/remove a member ⇒ create /
 * tombstone the membership edge. Matched by stable external id, never by displayName, so a SCIM group
 * never clobbers a same-named manual team. Idempotent + audited (FR-013/FR-015).
 */
export class ScimGroupService {
  constructor(
    private readonly store: ScimStore,
    private readonly audit: ScimAuditSink,
  ) {}

  private project(g: ProvisionedGroup): ScimGroup {
    return toScimGroup({
      id: g.nodeId,
      externalId: g.externalId,
      displayName: g.displayName,
      memberIds: g.memberAccountIds,
    });
  }

  async create(body: ScimGroup): Promise<ScimGroup> {
    if (!body.displayName) throw scimBadRequest('displayName is required', 'invalidValue');
    const externalId = groupExternalKey(body);
    const group = await this.store.upsertGroup({ externalId, displayName: body.displayName });
    // Initial members, if any.
    for (const m of body.members ?? []) {
      await this.store.addGroupMember(group.nodeId, m.value);
    }
    const fresh = (await this.store.findGroupByExternalId(externalId)) ?? group;
    await this.audit.record({ action: 'scim.group.create', target: group.nodeId, payload: { externalId } });
    return this.project(fresh);
  }

  async get(externalId: string): Promise<ScimGroup> {
    const g = await this.store.findGroupByExternalId(externalId);
    if (!g) throw scimNotFound('Group not found');
    return this.project(g);
  }

  /** PATCH: add/remove members (the common Okta/Entra group-sync op). */
  async patch(externalId: string, body: unknown): Promise<ScimGroup> {
    const group = await this.store.findGroupByExternalId(externalId);
    if (!group) throw scimNotFound('Group not found');
    const ops = parsePatch(body);
    for (const op of ops) {
      await this.applyOp(group.nodeId, op);
    }
    const fresh = (await this.store.findGroupByExternalId(externalId))!;
    await this.audit.record({ action: 'scim.group.patch', target: group.nodeId, payload: { externalId } });
    return this.project(fresh);
  }

  private async applyOp(nodeId: string, op: ScimPatchOp): Promise<void> {
    const verb = op.op.toLowerCase();
    const path = op.path?.toLowerCase();
    const memberIds = extractMemberValues(op.value);
    if (path && path.startsWith('members')) {
      if (verb === 'add') {
        for (const id of memberIds) await this.store.addGroupMember(nodeId, id);
      } else if (verb === 'remove') {
        // `members[value eq "x"]` style remove: pull the id from the filter path or the value.
        const fromFilter = /value eq "([^"]+)"/i.exec(op.path ?? '')?.[1];
        const ids = fromFilter ? [fromFilter] : memberIds;
        for (const id of ids) await this.store.removeGroupMember(nodeId, id);
      } else if (verb === 'replace') {
        // Replace the membership set: clear then add. (v1: additive replace of the provided set.)
        for (const id of memberIds) await this.store.addGroupMember(nodeId, id);
      }
    }
    // Unknown paths (e.g. displayName patch) are ignored per SCIM in v1, never a 500.
  }

  /** DELETE / deactivate a group: tombstone all its membership edges (members lose inherited access). */
  async remove(externalId: string): Promise<void> {
    const g = await this.store.removeGroup(externalId);
    if (!g) throw scimNotFound('Group not found');
    await this.audit.record({ action: 'scim.group.delete', target: g.nodeId, payload: { externalId } });
  }
}

/** Extract member account ids from a PATCH value (an array of {value} or a single {value}). */
function extractMemberValues(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value
      .map((m) => (m && typeof m === 'object' ? (m as { value?: string }).value : undefined))
      .filter((v): v is string => typeof v === 'string');
  }
  if (value && typeof value === 'object' && typeof (value as { value?: string }).value === 'string') {
    return [(value as { value: string }).value];
  }
  return [];
}
