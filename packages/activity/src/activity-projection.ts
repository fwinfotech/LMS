import { auditDeepLink, describeAudit, describeDocOp } from './describe';
import type { ActivityItem, AuditInputRecord, CrdtOpInputRecord } from './types';

/**
 * Merge the append-only audit trail with the CRDT op/version history into one reverse-chronological
 * `ActivityItem[]` (FR-014). Pure and framework-agnostic (Art. X) — no pg / React / Fastify. Ordering
 * is by `created` descending with `seq` as a deterministic tiebreak. Document items carry a deep-link
 * target so the UI can navigate into time-travel (FR-015).
 *
 * Tenant safety (FR-011 / INV-3): this function only orders the records it is given — the CALLER must
 * pass workspace-scoped inputs. To make that contract checkable, an optional `workspaceId` filters out
 * any audit record that does not belong to it (defense in depth so a mis-scoped query can never leak a
 * foreign-workspace item through the projection).
 */
export function mergeActivity(
  auditRecords: readonly AuditInputRecord[],
  crdtOps: readonly CrdtOpInputRecord[],
  opts: { workspaceId?: string } = {},
): ActivityItem[] {
  const items: ActivityItem[] = [];

  for (const r of auditRecords) {
    if (opts.workspaceId !== undefined && r.workspaceId !== opts.workspaceId) continue;
    items.push({
      id: `audit:${r.seq}`,
      kind: r.action.startsWith('doc.') ? 'doc' : 'audit',
      actorId: r.actorId,
      action: r.action,
      target: r.target,
      description: describeAudit(r),
      created: r.created,
      seq: r.seq,
      deepLink: auditDeepLink(r),
    });
  }

  for (const op of crdtOps) {
    items.push({
      id: `op:${op.docId}:${op.serverSeq}`,
      kind: 'doc',
      actorId: op.clientId,
      action: 'doc.op.committed',
      target: op.docId,
      description: describeDocOp(op.docId, op.clientId),
      created: op.created,
      seq: op.serverSeq,
      deepLink: { docId: op.docId, version: op.serverSeq },
    });
  }

  items.sort((a, b) => {
    if (a.created !== b.created) return a.created < b.created ? 1 : -1;
    return b.seq - a.seq;
  });
  return items;
}
