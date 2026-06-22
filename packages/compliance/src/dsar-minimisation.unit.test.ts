import { describe, expect, it } from 'vitest';

import { DsarExporter } from './dsar-export';
import { FakeComplianceGraph, makeEdge, makeNode } from './fakes';
import { computeSubjectSubgraph } from './subject-subgraph';

const WS = 'ws-1';
const SUBJECT = 'subject-A';
const OTHER = 'subject-B';

describe('DSAR data-minimisation (057, FR-018, SC-006)', () => {
  it('drops another subject’s free-text content but keeps the connecting reference', async () => {
    const g = new FakeComplianceGraph();
    g.addNode(makeNode({ id: SUBJECT, workspaceId: WS, type: 'Person', properties: { name: 'Alice' } }));
    g.addNode(makeNode({ id: 'thread', workspaceId: WS, createdBy: SUBJECT, properties: { title: 'shared thread' } }));
    // My own comment edge (kept verbatim).
    g.addEdge(
      makeEdge({ id: 'mine', workspaceId: WS, from: 'thread', to: 'thread', type: 'mentions', properties: { actor: SUBJECT, content: 'my words' } }),
    );
    // Another subject's comment in the same thread (content minimised, reference kept).
    g.addEdge(
      makeEdge({ id: 'theirs', workspaceId: WS, from: 'thread', to: 'thread', type: 'mentions', properties: { actor: OTHER, content: 'their secret' } }),
    );

    const sub = await computeSubjectSubgraph(g, WS, SUBJECT);
    const pkg = new DsarExporter(() => '2026-06-20T00:00:00.000Z').export(sub);

    const mine = pkg.incidentEdges.find((e) => e.id === 'mine')!;
    const theirs = pkg.incidentEdges.find((e) => e.id === 'theirs')!;
    expect(mine.properties['content']).toBe('my words'); // own content kept
    expect(theirs.properties['content']).toBe('[minimised]'); // foreign content dropped
    expect(theirs.properties['actor']).toBe(OTHER); // connecting reference kept
  });

  it('manifest enumerates the included categories + scope boundary', async () => {
    const g = new FakeComplianceGraph();
    g.addNode(makeNode({ id: SUBJECT, workspaceId: WS, type: 'Person', properties: { name: 'Alice' } }));
    g.addNode(makeNode({ id: 'task-1', workspaceId: WS, createdBy: SUBJECT, properties: { title: 't' } }));
    const sub = await computeSubjectSubgraph(g, WS, SUBJECT);
    const pkg = new DsarExporter().export(sub);
    expect(pkg.manifest.categories).toEqual(expect.arrayContaining(['person', 'authoredNodes']));
    expect(pkg.manifest.scope).toBe('workspace:ws-1');
    expect(pkg.manifest.counts.authoredNodes).toBe(1);
    expect(pkg.schema).toBe('novaflow.dsar.v1');
  });

  it('contains no node belonging to another subject', async () => {
    const g = new FakeComplianceGraph();
    g.addNode(makeNode({ id: SUBJECT, workspaceId: WS, type: 'Person', properties: { name: 'Alice' } }));
    g.addNode(makeNode({ id: 'task-2', workspaceId: WS, createdBy: OTHER, properties: { title: 'theirs' } }));
    const sub = await computeSubjectSubgraph(g, WS, SUBJECT);
    const pkg = new DsarExporter().export(sub);
    expect(pkg.authoredNodes.find((n) => n.id === 'task-2')).toBeUndefined();
  });
});
