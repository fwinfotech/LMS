import type { GraphNode } from '@repo/graph-core';
import { ForbiddenError } from '@repo/novaflow-shared-kernel';
import { atLeast, type PolicyService } from '@repo/permissions';

import type { Principal } from '../shared/principal';
import { policyPrincipal } from '../shared/workspace-authz';

/**
 * The single read-target chokepoint every collaboration write passes through (050 T011, FR-025,
 * Art. III). A member must be able to READ a target node to comment on / react to / follow / mention
 * into it. Throws a typed ForbiddenError (mapped to a 403 envelope, never a 500) when the principal
 * cannot read the node. Workspace isolation is enforced inside `canReadNode` (different workspace →
 * false) AND upstream by loading the node workspace-scoped (a cross-workspace id is a typed 404).
 */
export function assertCanReadTarget(policy: PolicyService, principal: Principal, node: GraphNode): void {
  const ok = policy.canReadNode(policyPrincipal(principal), {
    id: node.id,
    workspaceId: node.workspaceId,
    ownerId: node.createdBy,
  });
  if (!ok) {
    throw new ForbiddenError('You may not read this resource', { role: principal.role, node: node.id });
  }
}

/**
 * Author-or-admin ownership gate for comment edit/delete (FR-005, Art. III). The author is the
 * principal recorded in `node.createdBy` (the server-set creator, never client-supplied); a workspace
 * admin (org_admin and above) may also edit/delete. Anyone else is forbidden with a typed error and no
 * effect. The comment node is loaded workspace-scoped by the caller, so cross-workspace ownership can
 * never pass.
 */
export function assertCommentOwnerOrAdmin(principal: Principal, comment: GraphNode): void {
  const isAuthor = comment.createdBy != null && comment.createdBy === principal.accountId;
  const isAdmin = atLeast(principal.role, 'org_admin');
  if (!isAuthor && !isAdmin) {
    throw new ForbiddenError('You may not modify this comment', {
      role: principal.role,
      comment: comment.id,
    });
  }
}
