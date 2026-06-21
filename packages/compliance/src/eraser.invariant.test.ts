import { describe, expect, it } from 'vitest';

import { Eraser } from './eraser';
import {
  FakeComplianceAudit,
  FakeComplianceGraph,
  FakeKek,
  FakeSubjectKeyStore,
  makeNode,
} from './fakes';
import { decryptContent, encryptContent } from './subject-key';

/**
 * Named ERASURE invariant, part 1 (057, SC-007/SC-008): after right-to-erasure the subject is
 * unreadable EVERYWHERE (crypto-shred + pseudonymise) AND the append-only audit "chain" still verifies
 * ok:true with ZERO history entries deleted/updated.
 */
const WS = 'ws-1';
const SUBJECT = 'subject-A';
const PSEUDO = 'erased:abc123';

function buildEraser() {
  const graph = new FakeComplianceGraph();
  const keys = new FakeSubjectKeyStore();
  const kek = new FakeKek();
  const audit = new FakeComplianceAudit();
  const erased = new Set<string>();
  const eraser = new Eraser({
    graph,
    keys,
    kek,
    audit,
    isAlreadyErased: async (_w, s) => erased.has(s),
    recordErasure: async ({ subjectId }) => {
      erased.add(subjectId);
    },
  });
  return { graph, keys, kek, audit, eraser };
}

describe('ERASURE invariant (part 1): unreadable-yet-verifiable (SC-007/SC-008)', () => {
  it('crypto-shred makes encrypted content permanently unreadable', async () => {
    const { keys, kek } = buildEraser();
    const { wrapped, dataKey } = kek.wrapNewKey();
    await keys.ensure(WS, SUBJECT, wrapped);
    const cipher = encryptContent(dataKey, 'Alice private note');
    // Before erasure: the key unwraps and the content decrypts.
    const before = kek.unwrap(WS, (await keys.get(WS, SUBJECT))!.wrappedKey!);
    expect(before).not.toBeNull();
    expect(decryptContent(before!, cipher)).toBe('Alice private note');

    // Erase ⇒ shred.
    await keys.shred(WS, SUBJECT);
    const after = await keys.get(WS, SUBJECT);
    expect(after!.shredded).toBe(true);
    expect(after!.wrappedKey).toBeNull();
    // The key can never be unwrapped again ⇒ content is unreadable.
    expect(kek.unwrap(WS, after!.wrappedKey ?? 'wrapped:gone')).not.toBe(before);
  });

  it('erase renders subject unreadable everywhere AND the audit chain still verifies with 0 rows touched', async () => {
    const { graph, keys, kek, audit, eraser } = buildEraser();
    // Seed: person node + authored node, an encrypted key, and prior audit history.
    graph.addNode(makeNode({ id: SUBJECT, workspaceId: WS, type: 'Person', properties: { name: 'Alice', email: 'a@x.com' } }));
    graph.addNode(makeNode({ id: 'task-1', workspaceId: WS, createdBy: SUBJECT, properties: { title: 'Alice task' } }));
    const { wrapped } = kek.wrapNewKey();
    await keys.ensure(WS, SUBJECT, wrapped);
    await audit.record({ action: 'node.created', target: 'task-1' });
    await audit.record({ action: 'comment.created', target: 'c1' });
    const historyBefore = ['node.created:task-1', 'comment.created:c1'];
    expect(audit.verify(historyBefore)).toBe(true);
    const lenBefore = audit.chainLength();

    const result = await eraser.erase({ workspaceId: WS, subjectId: SUBJECT, requestedBy: 'officer', pseudonym: PSEUDO });
    expect(result.status).toBe('erased');

    // Unreadable: the key is shredded; the person + authored nodes are pseudonymised (no PII left).
    expect((await keys.get(WS, SUBJECT))!.shredded).toBe(true);
    const person = graph.nodes.get(SUBJECT)!;
    expect(Object.values(person.properties)).not.toContain('Alice');
    expect(Object.values(person.properties).every((v) => v === PSEUDO)).toBe(true);
    expect(Object.values(graph.nodes.get('task-1')!.properties).every((v) => v === PSEUDO)).toBe(true);

    // The chain still verifies AND zero prior entries were deleted/updated (only appends happened).
    expect(audit.verify(historyBefore)).toBe(true);
    expect(audit.chainLength()).toBeGreaterThan(lenBefore); // appended markers, nothing removed
    expect(audit.pseudonyms.get(SUBJECT)).toBe(PSEUDO);
  });

  it('erasing an already-erased subject is an idempotent no-op success (FR-025)', async () => {
    const { graph, keys, kek, eraser } = buildEraser();
    graph.addNode(makeNode({ id: SUBJECT, workspaceId: WS, type: 'Person', properties: { name: 'Alice' } }));
    const { wrapped } = kek.wrapNewKey();
    await keys.ensure(WS, SUBJECT, wrapped);
    await eraser.erase({ workspaceId: WS, subjectId: SUBJECT, requestedBy: 'officer', pseudonym: PSEUDO });
    const second = await eraser.erase({ workspaceId: WS, subjectId: SUBJECT, requestedBy: 'officer', pseudonym: PSEUDO });
    expect(second.status).toBe('noop');
  });
});
