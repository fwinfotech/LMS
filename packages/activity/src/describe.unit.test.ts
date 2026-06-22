import { describe, expect, it } from 'vitest';

import { auditDeepLink, describeActor, describeAudit, REMOVED_ACTOR_LABEL } from './describe';
import type { AuditInputRecord } from './types';

const rec = (over: Partial<AuditInputRecord>): AuditInputRecord => ({
  seq: 1,
  workspaceId: 'ws-1',
  actorId: 'alice',
  action: 'node.created',
  target: 'node-1',
  payload: {},
  created: '2026-06-20T00:00:00.000Z',
  ...over,
});

describe('describe (042 US3)', () => {
  it('renders actor/action/target as a human-readable string', () => {
    expect(describeAudit(rec({}))).toBe('alice created node-1');
    expect(describeAudit(rec({ action: 'node.deleted', target: 'n2' }))).toBe('alice deleted n2');
    expect(describeAudit(rec({ action: 'edge.created', target: 'e1' }))).toBe('alice linked e1');
  });

  it('renders a removed/pseudonymized actor with a placeholder label (FR-023)', () => {
    expect(describeActor(null)).toBe(REMOVED_ACTOR_LABEL);
    expect(describeActor('')).toBe(REMOVED_ACTOR_LABEL);
    expect(describeAudit(rec({ actorId: null }))).toBe(`${REMOVED_ACTOR_LABEL} created node-1`);
  });

  it('degrades an unknown action to the raw action name (never breaks the feed)', () => {
    expect(describeAudit(rec({ action: 'weird.thing', target: 't' }))).toBe('alice weird.thing t');
  });

  it('builds a deep-link for document actions only', () => {
    expect(auditDeepLink(rec({ action: 'node.created' }))).toBeNull();
    expect(
      auditDeepLink(rec({ action: 'doc.op.committed', target: 'doc-1', payload: { docId: 'doc-1', version: 7 } })),
    ).toEqual({ docId: 'doc-1', version: 7 });
  });

  it('degrades a missing version to a NaN version so the UI can fall back to the history view', () => {
    const link = auditDeepLink(rec({ action: 'doc.restored', target: 'doc-1', payload: { docId: 'doc-1' } }));
    expect(link?.docId).toBe('doc-1');
    expect(Number.isNaN(link?.version)).toBe(true);
  });
});
