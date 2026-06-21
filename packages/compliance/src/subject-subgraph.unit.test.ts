import { describe, expect, it } from 'vitest';

import { FakeComplianceGraph, makeEdge, makeNode } from './fakes';
import { type AuditRefSource, computeSubjectSubgraph } from './subject-subgraph';

const WS = 'ws-1';
const SUBJECT = 'subject-A';
const OTHER = 'subject-B';

const auditSource: AuditRefSource = {
  async auditRefsForSubject(_ws, subjectId) {
    return subjectId === SUBJECT
      ? [
          { seq: 1, action: 'node.created', role: 'actor' },
          { seq: 5, action: 'comment.created', role: 'target' },
        ]
      : [];
  },
};

describe('computeSubjectSubgraph (057, FR-016)', () => {
  it('includes person node + authored nodes + incident edges + audit-as-actor/target', async () => {
    const g = new FakeComplianceGraph();
    g.addNode(makeNode({ id: SUBJECT, workspaceId: WS, type: 'Person', properties: { name: 'Alice' } }));
    g.addNode(makeNode({ id: 'task-1', workspaceId: WS, createdBy: SUBJECT, properties: { title: 'mine' } }));
    g.addNode(makeNode({ id: 'task-2', workspaceId: WS, createdBy: OTHER, properties: { title: 'theirs' } }));
    g.addEdge(makeEdge({ id: 'e1', workspaceId: WS, from: 'task-1', to: 'task-2', type: 'depends_on' }));
    g.addEdge(makeEdge({ id: 'e2', workspaceId: WS, from: 'c1', to: 'c1', type: 'mentions', properties: { recipient: SUBJECT } }));

    const sub = await computeSubjectSubgraph(g, WS, SUBJECT, auditSource);

    expect(sub.personNode?.id).toBe(SUBJECT);
    expect(sub.authoredNodes.map((n) => n.id)).toEqual(['task-1']); // not task-2 (other subject's)
    expect(sub.incidentEdges.map((e) => e.id).sort()).toEqual(['e1', 'e2']);
    expect(sub.auditRefs).toHaveLength(2);
  });

  it('excludes other subjects: another subject’s authored node is never in the set', async () => {
    const g = new FakeComplianceGraph();
    g.addNode(makeNode({ id: 'task-2', workspaceId: WS, createdBy: OTHER, properties: { title: 'theirs' } }));
    const sub = await computeSubjectSubgraph(g, WS, SUBJECT);
    expect(sub.authoredNodes).toHaveLength(0);
    expect(sub.personNode).toBeNull();
  });

  it('is workspace-scoped: a node in another workspace is never traversed (Art. II)', async () => {
    const g = new FakeComplianceGraph();
    g.addNode(makeNode({ id: 'task-x', workspaceId: 'ws-OTHER', createdBy: SUBJECT, properties: { title: 'x' } }));
    const sub = await computeSubjectSubgraph(g, WS, SUBJECT);
    expect(sub.authoredNodes).toHaveLength(0);
  });
});
