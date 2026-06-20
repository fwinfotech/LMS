import type { GraphEdge, ID } from '@novaflow/graph-core';
import type { Principal } from '@novaflow/permissions';
import { describe, expect, it } from 'vitest';

import { AuthzService, type TargetNode } from './authz-service';
import type { AuthzGraphPort } from './effective-permission';
import { GRANTED_ACCESS_EDGE_TYPE } from './grant-edge';
import { atLeastLevel, type PermissionLevel } from './levels';

class FakeGraph implements AuthzGraphPort {
  private readonly edges: GraphEdge[] = [];
  private seq = 0;
  link(ws: ID, from: ID, to: ID, type: string, properties: Record<string, unknown> = {}): GraphEdge {
    const e: GraphEdge = {
      id: `e${++this.seq}`, workspaceId: ws, from, to, type, properties,
      created: '2026-06-20T00:00:00.000Z', deleted: null,
    };
    this.edges.push(e);
    return e;
  }
  grant(ws: ID, subject: ID, target: ID, level: PermissionLevel, grantor: ID): GraphEdge {
    return this.link(ws, subject, target, GRANTED_ACCESS_EDGE_TYPE, { level, grantor });
  }
  async outgoing(ws: ID, from: ID, type?: string): Promise<GraphEdge[]> {
    return this.edges.filter((e) => e.workspaceId === ws && e.from === from && !e.deleted && (!type || e.type === type));
  }
  async incoming(ws: ID, to: ID, type?: string): Promise<GraphEdge[]> {
    return this.edges.filter((e) => e.workspaceId === ws && e.to === to && !e.deleted && (!type || e.type === type));
  }
}

const WS = 'ws1';
const member = (accountId: string, ws = WS): Principal => ({ accountId, workspaceId: ws, role: 'member' });
const node = (id: ID, createdBy: string | null = null, ws = WS): TargetNode => ({ id, workspaceId: ws, createdBy });

/**
 * AUTHZ-TRUST-SPINE (the epic's named safety invariant, Art. I):
 *  - preview == enforcement (the explain level always agrees with canRead/canModify/canDelete);
 *  - no grant raises access above the grantor's own effective level (no escalation);
 *  - the inbound traversal terminates on cyclic containment;
 *  - the engine never leaks across a workspace boundary.
 */
describe('AUTHZ-TRUST-SPINE: effective-permission engine invariants', () => {
  it('preview == enforcement across ownership / direct-grant / subtree-grant / role-default (FR-023, SC-005)', async () => {
    const g = new FakeGraph();
    g.link(WS, 'T', 'E', 'part_of');
    g.grant(WS, 'B', 'E', 'read', 'OWNER'); // subtree read for B on T
    g.grant(WS, 'C', 'N', 'write', 'OWNER'); // direct write for C on N
    const authz = new AuthzService(g);

    // A sampled matrix of (principal, target) — the explained level MUST equal the enforcement decision.
    const cases: Array<{ p: Principal; target: TargetNode }> = [
      { p: member('OWNER'), target: node('N', 'OWNER') }, // ownership
      { p: member('C'), target: node('N') }, // direct grant
      { p: member('B'), target: node('T') }, // subtree grant
      { p: member('D'), target: node('N') }, // role default
      { p: { accountId: 'X', workspaceId: WS, role: 'guest' }, target: node('N') }, // none
      { p: { accountId: 'ADM', workspaceId: WS, role: 'org_admin' }, target: node('N') }, // admin
    ];

    for (const { p, target } of cases) {
      const { level } = await authz.effectivePermission(p, target);
      // Enforcement is derived from the SAME traversal — assert each predicate matches the level ladder.
      expect(await authz.canRead(p, target)).toBe(atLeastLevel(level, 'read'));
      expect(await authz.canModify(p, target)).toBe(atLeastLevel(level, 'write'));
      expect(await authz.canDelete(p, target)).toBe(atLeastLevel(level, 'write'));
    }
  });

  it('no-escalation: a grantor can only confer up to their own effective level (FR-012, SC-007)', async () => {
    const g = new FakeGraph();
    g.grant(WS, 'GRANTOR', 'N', 'write', 'OWNER'); // GRANTOR holds write on N
    const authz = new AuthzService(g);
    const grantor = member('GRANTOR');

    // Can grant up to write (own level), never admin (above own level).
    await expect(authz.assertCanGrant(grantor, node('N'), 'read')).resolves.toBeUndefined();
    await expect(authz.assertCanGrant(grantor, node('N'), 'write')).resolves.toBeUndefined();
    await expect(authz.assertCanGrant(grantor, node('N'), 'admin')).rejects.toThrow();

    // A member with only the role default (read) cannot grant write.
    await expect(authz.assertCanGrant(member('NOBODY'), node('N'), 'write')).rejects.toThrow();
  });

  it('terminates on a containment cycle and returns a result (FR-018, Acceptance 3.4)', async () => {
    const g = new FakeGraph();
    // A cycle: X part_of Y, Y part_of X. A grant on Y should reach X without looping.
    g.link(WS, 'X', 'Y', 'part_of');
    g.link(WS, 'Y', 'X', 'part_of');
    g.grant(WS, 'B', 'Y', 'read', 'OWNER');
    const authz = new AuthzService(g);

    const r = await authz.effectivePermission(member('B'), node('X'));
    expect(r.level).toBe('read'); // reachable across the cycle, and the call returned (did not hang)
  });

  it('workspace isolation: a principal in ws A has none on any target in ws B (FR-007, SC-006)', async () => {
    const g = new FakeGraph();
    g.grant('wsB', 'B', 'N', 'admin', 'OWNER'); // a grant entirely inside ws B
    const authz = new AuthzService(g);

    // B's principal is anchored in ws A; the target is in ws B → no level, no facts.
    const r = await authz.effectivePermission(member('B', 'wsA'), node('N', null, 'wsB'));
    expect(r.level).toBe('none');
    expect(r.explanation.every((x) => !('grantEdgeId' in x))).toBe(true);
  });

  it('SC-008 performance: a ~1,000-node subtree with a cycle resolves quickly and terminates', async () => {
    const g = new FakeGraph();
    // A chain T0 part_of T1 part_of ... part_of T999, plus a back-edge to make a cycle.
    const N = 1000;
    for (let i = 0; i < N - 1; i++) g.link(WS, `T${i}`, `T${i + 1}`, 'part_of');
    g.link(WS, `T${N - 1}`, 'T0', 'part_of'); // cycle
    g.grant(WS, 'B', `T${N - 1}`, 'read', 'OWNER'); // grant at the top of the chain
    const authz = new AuthzService(g);

    const start = Date.now();
    const r = await authz.effectivePermission(member('B'), node('T0'));
    const elapsed = Date.now() - start;
    expect(r.level).toBe('read'); // the grant flows down the whole chain
    expect(elapsed).toBeLessThan(200); // interactive budget (SC-008)
  });
});
