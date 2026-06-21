import type { GraphEdge, ID } from '@novaflow/graph-core';
import type { Principal } from '@novaflow/permissions';
import { describe, expect, it } from 'vitest';

import { AuthzService, type TargetNode } from './authz-service';
import type { AuthzGraphPort } from './effective-permission';
import { GRANTED_ACCESS_EDGE_TYPE } from './grant-edge';
import type { PermissionLevel } from './levels';

/**
 * An in-memory AuthzGraphPort (Art. X — the engine is pure over the edge port, so it tests with no DB).
 * Edges are workspace-scoped + live; outgoing/incoming mirror the PgEdgeRepository contract exactly.
 */
class FakeGraph implements AuthzGraphPort {
  private readonly edges: GraphEdge[] = [];
  private seq = 0;

  link(ws: ID, from: ID, to: ID, type: string, properties: Record<string, unknown> = {}): GraphEdge {
    const e: GraphEdge = {
      id: `e${++this.seq}`,
      workspaceId: ws,
      from,
      to,
      type,
      properties,
      created: '2026-06-20T00:00:00.000Z',
      deleted: null,
    };
    this.edges.push(e);
    return e;
  }

  grant(ws: ID, subject: ID, target: ID, level: PermissionLevel, grantor: ID, extra: Record<string, unknown> = {}): GraphEdge {
    return this.link(ws, subject, target, GRANTED_ACCESS_EDGE_TYPE, { level, grantor, ...extra });
  }

  revoke(id: ID): void {
    const e = this.edges.find((x) => x.id === id);
    if (e) e.deleted = '2026-06-20T01:00:00.000Z';
  }

  async outgoing(ws: ID, from: ID, type?: string): Promise<GraphEdge[]> {
    return this.edges.filter(
      (e) => e.workspaceId === ws && e.from === from && !e.deleted && (!type || e.type === type),
    );
  }

  async incoming(ws: ID, to: ID, type?: string): Promise<GraphEdge[]> {
    return this.edges.filter(
      (e) => e.workspaceId === ws && e.to === to && !e.deleted && (!type || e.type === type),
    );
  }
}

const WS = 'ws1';
const member = (accountId: string): Principal => ({ accountId, workspaceId: WS, role: 'member' });
const node = (id: ID, createdBy: string | null = null): TargetNode => ({ id, workspaceId: WS, createdBy });

describe('effective-permission engine (unit)', () => {
  // --- US2: direct grant ---
  it('US2: a direct grant raises the effective level for the subject only', async () => {
    const g = new FakeGraph();
    g.grant(WS, 'B', 'N', 'write', 'A');
    const authz = new AuthzService(g);

    const forB = await authz.effectivePermission(member('B'), node('N'));
    expect(forB.level).toBe('write');

    // A sibling node M with no grant stays at the role default (read) for B.
    const onSibling = await authz.effectivePermission(member('B'), node('M'));
    expect(onSibling.level).toBe('read');

    // A different member C with no grant gets only the role default on N.
    const forC = await authz.effectivePermission(member('C'), node('N'));
    expect(forC.level).toBe('read');
  });

  it('US2: a revoked (soft-deleted) grant no longer applies', async () => {
    const g = new FakeGraph();
    const grant = g.grant(WS, 'B', 'N', 'write', 'A');
    const authz = new AuthzService(g);
    expect((await authz.effectivePermission(member('B'), node('N'))).level).toBe('write');

    g.revoke(grant.id);
    expect((await authz.effectivePermission(member('B'), node('N'))).level).toBe('read');
    expect(await authz.canModify(member('B'), node('N'))).toBe(false);
  });

  // --- US3: subtree inheritance ---
  it('US3: a grant on a container reaches descendants via containment', async () => {
    const g = new FakeGraph();
    // T1 part_of E, T2 part_of E
    g.link(WS, 'T1', 'E', 'part_of');
    g.link(WS, 'T2', 'E', 'part_of');
    g.grant(WS, 'B', 'E', 'read', 'A');
    const authz = new AuthzService(g);

    expect(await authz.canRead(member('B'), node('T1'))).toBe(true);
    expect(await authz.canRead(member('B'), node('T2'))).toBe(true);
  });

  it('US3: a later-added child is immediately covered; a non-descendant is excluded', async () => {
    const g = new FakeGraph();
    g.link(WS, 'T1', 'E', 'part_of');
    g.grant(WS, 'B', 'E', 'read', 'A');
    const authz = new AuthzService(g);

    // U is not contained by E.
    const onU = await authz.effectivePermission(member('B'), node('U'));
    expect(onU.explanation.some((x) => 'kind' in x && x.kind === 'subtree-grant')).toBe(false);

    // Add T3 later — covered without a new grant.
    g.link(WS, 'T3', 'E', 'part_of');
    expect(await authz.canRead(member('B'), node('T3'))).toBe(true);
  });

  it('US3: inherited read does not elevate to write on a child (FR-020)', async () => {
    const g = new FakeGraph();
    g.link(WS, 'T', 'E', 'part_of');
    g.grant(WS, 'B', 'E', 'read', 'A');
    const authz = new AuthzService(g);

    const onChild = await authz.effectivePermission(member('B'), node('T'));
    expect(onChild.level).toBe('read');
    expect(await authz.canModify(member('B'), node('T'))).toBe(false);
  });

  // --- US4: explanation content + conflict resolution ---
  it('US4: ownership is cited for the owner', async () => {
    const g = new FakeGraph();
    const authz = new AuthzService(g);
    const r = await authz.effectivePermission(member('A'), node('N', 'A'));
    expect(r.level).toBe('admin');
    expect(r.explanation.some((x) => 'kind' in x && x.kind === 'ownership')).toBe(true);
  });

  it('US4: a subtree grant cites the grant edge and the containment path', async () => {
    const g = new FakeGraph();
    g.link(WS, 'T', 'E', 'part_of');
    const grant = g.grant(WS, 'B', 'E', 'read', 'A');
    const authz = new AuthzService(g);

    const r = await authz.effectivePermission(member('B'), node('T'));
    const sub = r.explanation.find((x) => 'kind' in x && x.kind === 'subtree-grant');
    expect(sub).toBeDefined();
    expect((sub as { grantEdgeId: string }).grantEdgeId).toBe(grant.id);
    expect((sub as { containmentPath: string[] }).containmentPath).toEqual(['E']);
  });

  it('US4: the role rule is cited for the role default; none with a reason when no access', async () => {
    const g = new FakeGraph();
    const authz = new AuthzService(g);
    const def = await authz.effectivePermission(member('B'), node('N'));
    expect(def.level).toBe('read');
    expect(def.explanation.some((x) => 'kind' in x && x.kind === 'role-default')).toBe(true);

    const guest: Principal = { accountId: 'G', workspaceId: WS, role: 'guest' };
    const none = await authz.effectivePermission(guest, node('N'));
    expect(none.level).toBe('none');
    expect(none.explanation.some((x) => 'kind' in x && x.kind === 'none')).toBe(true);
  });

  it('US4: conflicting grants resolve most-permissive deterministically (FR-017)', async () => {
    const g = new FakeGraph();
    g.grant(WS, 'B', 'N', 'read', 'A');
    g.grant(WS, 'B', 'N', 'admin', 'A');
    g.grant(WS, 'B', 'N', 'comment', 'A');
    const authz = new AuthzService(g);
    const r = await authz.effectivePermission(member('B'), node('N'));
    expect(r.level).toBe('admin');
  });

  // --- US5: group + edge-scoped grants ---
  it('US5: a group grant is inherited via the membership edge; removing it revokes', async () => {
    const g = new FakeGraph();
    // P is assigned_to team T (member→group), team T has a read grant on E.
    const membership = g.link(WS, 'P', 'T', 'assigned_to');
    g.grant(WS, 'T', 'E', 'read', 'A');
    const authz = new AuthzService(g);

    expect(await authz.canRead(member('P'), node('E'))).toBe(true);
    const r = await authz.effectivePermission(member('P'), node('E'));
    expect(r.explanation.some((x) => 'kind' in x && x.kind === 'group-grant')).toBe(true);

    g.revoke(membership.id);
    const after = await authz.effectivePermission(member('P'), node('E'));
    expect(after.explanation.some((x) => 'kind' in x && x.kind === 'group-grant')).toBe(false);
  });

  it('US5: a direct personal grant resolves most-permissive vs a weaker group grant', async () => {
    const g = new FakeGraph();
    g.link(WS, 'P', 'T', 'assigned_to');
    g.grant(WS, 'T', 'N', 'read', 'A'); // weaker group grant
    g.grant(WS, 'P', 'N', 'write', 'A'); // stronger personal grant
    const authz = new AuthzService(g);
    expect((await authz.effectivePermission(member('P'), node('N'))).level).toBe('write');
  });

  it('US5: an edge-scoped grant applies only to the named edge', async () => {
    const g = new FakeGraph();
    g.grant(WS, 'B', 'N', 'read', 'A', { targetEdgeId: 'edge-1' });
    const authz = new AuthzService(g);

    // Asking about edge-1: the edge grant applies.
    const onEdge = await authz.effectivePermission(member('B'), node('N'), { targetEdgeId: 'edge-1' });
    expect(onEdge.level).toBe('read');
    expect(onEdge.explanation.some((x) => 'kind' in x && x.kind === 'edge-grant')).toBe(true);

    // Asking about a different edge: the edge grant does NOT apply.
    const onOther = await authz.effectivePermission(member('B'), node('N'), { targetEdgeId: 'edge-2' });
    expect(onOther.explanation.some((x) => 'kind' in x && x.kind === 'edge-grant')).toBe(false);

    // Asking about the node itself: the edge-scoped grant is skipped (node-level stays role default).
    const onNode = await authz.effectivePermission(member('B'), node('N'));
    expect(onNode.explanation.some((x) => 'kind' in x && x.kind === 'edge-grant')).toBe(false);
  });
});
