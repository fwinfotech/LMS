import type { AuditInputRecord, DeepLinkTarget } from './types';

/** Rendered when an actor has been removed or pseudonymized for erasure (FR-023). */
export const REMOVED_ACTOR_LABEL = 'a removed member';

/**
 * Resolve an actor id to a display label. A null/empty actor (system action, or a person crypto-shredded
 * /pseudonymized for erasure) renders the safe placeholder rather than leaking erased data or failing
 * (FR-023). A non-empty id is returned as-is for the caller to map to a display name.
 */
export function describeActor(actorId: string | null | undefined): string {
  if (actorId === null || actorId === undefined || actorId === '') return REMOVED_ACTOR_LABEL;
  return actorId;
}

const ACTION_VERB: Record<string, string> = {
  'node.created': 'created',
  'node.updated': 'updated',
  'node.deleted': 'deleted',
  'edge.created': 'linked',
  'doc.op.committed': 'edited document',
  'doc.restored': 'restored document',
  'member.role.changed': 'changed a member role',
  'conflict.resolved': 'resolved a conflict on',
};

/**
 * A plain-language description of an audit record: `<actor> <verb> <target>` (FR-014). Unknown actions
 * degrade to the raw action name so a new action type never breaks the feed.
 */
export function describeAudit(record: AuditInputRecord): string {
  const actor = describeActor(record.actorId);
  const verb = ACTION_VERB[record.action] ?? record.action;
  const target = record.target ? ` ${record.target}` : '';
  return `${actor} ${verb}${target}`.trim();
}

/** A plain-language description of a CRDT document op. */
export function describeDocOp(docId: string, clientId: string): string {
  return `${describeActor(clientId)} edited document ${docId}`;
}

/**
 * The deep-link target for an audit record, if it corresponds to a document change (FR-015). Returns
 * null for non-document actions. The version is read from the bounded payload summary; when it is
 * missing/unresolvable the caller degrades to the doc's history view (edge case handled in the UI).
 */
export function auditDeepLink(record: AuditInputRecord): DeepLinkTarget | null {
  if (record.action !== 'doc.op.committed' && record.action !== 'doc.restored') return null;
  const docId = typeof record.payload['docId'] === 'string' ? (record.payload['docId'] as string) : record.target;
  if (!docId) return null;
  const rawVersion = record.payload['version'];
  const version = typeof rawVersion === 'number' && Number.isFinite(rawVersion) ? rawVersion : NaN;
  // A missing/unresolvable version still deep-links to the doc (version NaN) so the UI can degrade to
  // the history view rather than throwing (edge case: time-travel target version missing).
  return { docId, version };
}
