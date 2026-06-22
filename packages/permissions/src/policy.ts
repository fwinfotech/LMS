import { EntitlementDeniedError, ForbiddenError, LimitReachedError } from '@repo/novaflow-shared-kernel';

import { type Action, atLeast, can, type Role, ROLE_ORDER } from './roles';

/**
 * 060 T017 — the entitlement gate passed to {@link PolicyService.assertCan}. Evaluated by the caller
 * (the entitlement check is an async aggregate, kept out of this pure sync seam) and handed in already
 * resolved. When `granted` is false, the seam raises a denial DISTINCT from a role FORBIDDEN (Art. III,
 * SC-003): a flag denial → ENTITLEMENT_DENIED, a numeric-limit denial → LIMIT_REACHED with counts.
 */
export interface EntitlementGate {
  granted: boolean;
  /** 'flag' → ENTITLEMENT_DENIED; 'limit' → LIMIT_REACHED. */
  kind: 'flag' | 'limit';
  /** The entitlement key (for the machine-readable details). */
  key: string;
  /** For a limit gate: the ceiling + current consumption (reported to the client). */
  limit?: number;
  current?: number;
}

export interface AssertCanOptions {
  /** When present, the action succeeds only if BOTH the role AND this entitlement gate permit it. */
  entitlement?: EntitlementGate;
}

/**
 * The highest role an actor may assign to someone else (FR-021): never above their own. An admin
 * cannot mint an owner; an owner can assign up to owner. This caps role grants so authority never
 * flows upward.
 */
export function highestAssignableRole(actorRole: Role): Role {
  return actorRole;
}

/** True when `actorRole` is permitted to assign `targetRole` (no upward grant). */
export function canAssignRole(actorRole: Role, targetRole: Role): boolean {
  return ROLE_ORDER.indexOf(targetRole) <= ROLE_ORDER.indexOf(highestAssignableRole(actorRole));
}

export interface Principal {
  accountId: string;
  workspaceId: string;
  role: Role;
}

export interface NodeRef {
  id: string;
  workspaceId: string;
  /** account id of the creator, when ownership is tracked. */
  ownerId?: string | null;
}

/** A set of node ids a guest/share principal is allowed to read. */
export interface ReadableScope {
  has(id: string): boolean;
}

/**
 * Canonical authorization policy (Art. III). Role-gated abilities, ownership-aware node
 * modification, and workspace-scoped reads. The visual permission editor + SCIM group mapping
 * (PRD §11) layer on top of this engine.
 */
export class PolicyService {
  can(principal: Principal, action: Action): boolean {
    return can(principal.role, action);
  }

  /**
   * The single authorization seam (Art. III). Role-gated by default; when `opts.entitlement` is
   * supplied (060), the action succeeds only when BOTH the role AND the entitlement permit it — no
   * plan-gated route bypasses this seam (FR-010, SC-003). `opts` defaults off so every existing call
   * site is unchanged. The role check runs FIRST: a forbidden role gets FORBIDDEN regardless of plan.
   */
  assertCan(principal: Principal, action: Action, opts?: AssertCanOptions): void {
    if (!this.can(principal, action)) {
      throw new ForbiddenError(`Role '${principal.role}' may not perform '${action}'`, {
        role: principal.role,
        action,
      });
    }
    const gate = opts?.entitlement;
    if (gate && !gate.granted) {
      // The denial reason is DISTINCT from the role denial above (SC-003).
      if (gate.kind === 'limit') {
        throw new LimitReachedError(`Plan limit reached for '${gate.key}'`, {
          entitlement: gate.key,
          limit: gate.limit,
          current: gate.current,
        });
      }
      throw new EntitlementDeniedError(`Your plan does not include '${gate.key}'`, {
        entitlement: gate.key,
      });
    }
  }

  canReadNode(principal: Principal, node: NodeRef, scope?: ReadableScope): boolean {
    if (principal.workspaceId !== node.workspaceId) return false;
    if (principal.role === 'guest') return scope ? scope.has(node.id) : false;
    return atLeast(principal.role, 'member');
  }

  /** Admins modify any node; members modify only nodes they own; guests never. */
  canModifyNode(principal: Principal, node: NodeRef): boolean {
    if (principal.workspaceId !== node.workspaceId) return false;
    if (atLeast(principal.role, 'org_admin')) return true;
    if (!can(principal.role, 'node:update')) return false;
    return node.ownerId != null && node.ownerId === principal.accountId;
  }

  assertCanModifyNode(principal: Principal, node: NodeRef): void {
    if (!this.canModifyNode(principal, node)) {
      throw new ForbiddenError('You may not modify this resource', {
        role: principal.role,
        node: node.id,
      });
    }
  }

  // --- 058 files & attachments: target-scoped gates (Art. III, FR-014) ---

  /**
   * Presign/finalize gate: the principal must be able to MODIFY the target entity an attachment is
   * linked to (a member can attach to a node they can modify; a guest never). Workspace-scoped. The
   * caller loads the target node first so this reflects ownership-aware modify rights, not a coarse
   * role check alone.
   */
  assertCanModifyTarget(principal: Principal, target: NodeRef): void {
    if (!can(principal.role, 'attachment:create')) {
      throw new ForbiddenError(`Role '${principal.role}' may not attach files`, { role: principal.role });
    }
    this.assertCanModifyNode(principal, target);
  }

  /**
   * Download/list gate: the principal must be able to READ the target entity the attachment is linked
   * to. Workspace-scoped; a guest reads only within an explicit readable scope.
   */
  assertCanReadTarget(principal: Principal, target: NodeRef, scope?: ReadableScope): void {
    if (!this.canReadNode(principal, target, scope)) {
      throw new ForbiddenError('You may not read this resource', {
        role: principal.role,
        node: target.id,
      });
    }
  }
}
