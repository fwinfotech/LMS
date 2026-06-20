import type { GraphNode, ID } from '@novaflow/graph-core';
import { atLeast, type Principal } from '@novaflow/permissions';
import { ForbiddenError } from '@novaflow/shared-kernel';

import {
  type AuthzGraphPort,
  computeGrantPermission,
  type EffectivePermissionInput,
  type GrantExplanation,
} from './effective-permission';
import { atLeastLevel, type EffectiveLevel, maxLevel, type PermissionLevel } from './levels';

/** A non-grant reason an effective level was reached (ownership / role / admin). */
export interface BaseExplanation {
  kind: 'ownership' | 'role-default' | 'admin' | 'none';
  level: EffectiveLevel;
  reason: string;
}

export type Explanation = BaseExplanation | (GrantExplanation & { reason?: string });

export interface EffectivePermission {
  level: EffectiveLevel;
  explanation: Explanation[];
}

/** The minimal node facts the ownership check needs (decoupled from the full GraphNode). */
export interface TargetNode {
  id: ID;
  workspaceId: ID;
  createdBy: string | null;
}

const toTarget = (n: GraphNode | TargetNode): TargetNode => ({
  id: n.id,
  workspaceId: n.workspaceId,
  createdBy: n.createdBy,
});

/**
 * The composition of role/ownership (`@novaflow/permissions`) with grant/subtree/group traversal
 * (`effective-permission.ts`). Single source of truth for BOTH enforcement and the explain preview
 * (AUTHZ-TRUST-SPINE: they share `effectivePermission`, so they cannot disagree).
 *
 * Resolution is most-permissive-wins (FR-017) across: admin role, ownership, role default, and grants.
 * Every decision is workspace-isolated: a principal in workspace A computes `none` on any target in
 * workspace B (Art. II, FR-007/FR-018).
 */
export class AuthzService {
  constructor(private readonly graph: AuthzGraphPort) {}

  /**
   * The full effective permission of `principal` on `target`, recomputed from the graph (FR-015). Used
   * verbatim by enforcement and by the explain API so preview == enforcement (FR-023, SC-005).
   */
  async effectivePermission(
    principal: Principal,
    target: GraphNode | TargetNode,
    opts: { targetEdgeId?: ID } = {},
  ): Promise<EffectivePermission> {
    const t = toTarget(target);

    // Workspace isolation FIRST (Art. II): no level, no facts leak across a workspace boundary.
    if (principal.workspaceId !== t.workspaceId) {
      return { level: 'none', explanation: [{ kind: 'none', level: 'none', reason: 'cross-workspace' }] };
    }

    const explanation: Explanation[] = [];
    const levels: EffectiveLevel[] = [];

    // Admin role: blanket admin on every node in the workspace (FR-005).
    if (atLeast(principal.role, 'org_admin')) {
      levels.push('admin');
      explanation.push({ kind: 'admin', level: 'admin', reason: `role '${principal.role}' administers the workspace` });
    } else if (t.createdBy != null && t.createdBy === principal.accountId) {
      // Ownership: the creator holds admin on their own node (admin = grant + delete authority).
      levels.push('admin');
      explanation.push({ kind: 'ownership', level: 'admin', reason: 'principal created this node' });
    } else if (atLeast(principal.role, 'member')) {
      // Role default: a member may read across the workspace (reads are role-open, Assumptions). This
      // does NOT confer modify — that comes only from ownership, admin, or a write+ grant.
      levels.push('read');
      explanation.push({ kind: 'role-default', level: 'read', reason: `role '${principal.role}' may read the workspace` });
    }

    // Grant / subtree / group contribution.
    const input: EffectivePermissionInput = {
      workspaceId: t.workspaceId,
      subjectId: principal.accountId,
      targetId: t.id,
      ...(opts.targetEdgeId ? { targetEdgeId: opts.targetEdgeId } : {}),
    };
    const grants = await computeGrantPermission(this.graph, input);
    if (grants.level !== 'none') {
      levels.push(grants.level);
      explanation.push(...grants.explanation);
    }

    const level = maxLevel(levels);
    if (level === 'none') {
      explanation.push({ kind: 'none', level: 'none', reason: 'no ownership, role, or grant applies' });
    }
    return { level, explanation };
  }

  /** True when the principal's effective level is at least `read` (FR-019). */
  async canRead(principal: Principal, target: GraphNode | TargetNode, opts: { targetEdgeId?: ID } = {}): Promise<boolean> {
    const { level } = await this.effectivePermission(principal, target, opts);
    return atLeastLevel(level, 'read');
  }

  /** True when the principal may modify the target: effective level >= write (FR-020). */
  async canModify(principal: Principal, target: GraphNode | TargetNode): Promise<boolean> {
    const { level } = await this.effectivePermission(principal, target);
    return atLeastLevel(level, 'write');
  }

  /**
   * True when the principal may delete the target. Deletion requires at least `write` and is NEVER
   * permitted at `comment` (FR-020): a comment grant can never structurally remove a node.
   */
  async canDelete(principal: Principal, target: GraphNode | TargetNode): Promise<boolean> {
    const { level } = await this.effectivePermission(principal, target);
    return atLeastLevel(level, 'write');
  }

  async assertCanModify(principal: Principal, target: GraphNode | TargetNode): Promise<void> {
    if (!(await this.canModify(principal, target))) {
      throw new ForbiddenError('You may not modify this resource', {
        role: principal.role,
        node: target.id,
      });
    }
  }

  async assertCanDelete(principal: Principal, target: GraphNode | TargetNode): Promise<void> {
    if (!(await this.canDelete(principal, target))) {
      throw new ForbiddenError('You may not delete this resource', {
        role: principal.role,
        node: target.id,
      });
    }
  }

  /**
   * No-escalation gate (FR-012, SC-007): a grantor may only confer a level they themselves hold on the
   * target. A grantor who holds `write` may grant up to `write`, never `admin`. Throws FORBIDDEN
   * otherwise — a grantor can never confer access they lack.
   */
  async assertCanGrant(
    grantor: Principal,
    target: GraphNode | TargetNode,
    level: PermissionLevel,
    opts: { targetEdgeId?: ID } = {},
  ): Promise<void> {
    const { level: grantorLevel } = await this.effectivePermission(grantor, target, opts);
    if (!atLeastLevel(grantorLevel, level)) {
      throw new ForbiddenError('A grantor cannot confer access above their own effective level', {
        role: grantor.role,
        node: target.id,
        requested: level,
        grantorLevel,
      });
    }
  }

  /**
   * Explain `subject`'s effective permission on `target` for `viewer` (FR-021, FR-022). Reuses the
   * EXACT same `effectivePermission` traversal as enforcement (single source of truth ⇒ preview ==
   * enforcement, FR-023). The self/other guard (FR-024) and cross-workspace refusal (FR-025) are
   * enforced at the route boundary before this is called; `subject` carries the principal to explain.
   */
  async explain(subject: Principal, target: GraphNode | TargetNode, opts: { targetEdgeId?: ID } = {}): Promise<EffectivePermission> {
    return this.effectivePermission(subject, target, opts);
  }
}
