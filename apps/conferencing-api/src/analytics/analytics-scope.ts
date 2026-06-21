import { HttpStatus } from '@nestjs/common';
import { roleHasPermission } from '@repo/conferencing-domain';

import { AuditRecorder } from '../audit/audit-recorder.service.js';
import { AppException } from '../common/app.exception.js';
import type { ActorRequest, RequestActor } from '../common/request-actor.js';
import { AnalyticsEvents } from './analytics-events.js';

/** Resolve the actor on an @OrgScoped route (the guard chain guarantees it is present). */
export function actorOf(req: ActorRequest): RequestActor {
  const actor = req.actor;
  if (actor === undefined) {
    throw new Error('actor missing on an @OrgScoped route — guard chain misconfigured');
  }
  return actor;
}

/** True for Owner/Admin/Auditor (the org-wide oversight roles). */
export function isOrgWideRole(actor: RequestActor): boolean {
  const role = actor.membership?.role;
  return role === 'OWNER' || role === 'ADMIN' || role === 'AUDITOR';
}

/** True when the actor is a HOST (own-scope only). */
export function isHost(actor: RequestActor): boolean {
  return actor.membership?.role === 'HOST';
}

/** Whether the actor holds billing:read (the revenue gate, R4). */
export function hasBillingRead(actor: RequestActor): boolean {
  const role = actor.membership?.role;
  return role !== undefined && roleHasPermission(role, 'billing:read');
}

/**
 * Record analytics.action_denied (default-deny) and throw 403 ANALYTICS_SCOPE_DENIED. Used for
 * own-scope / billing-gated / cross-scope denials (a crafted request is DENIED, not hidden).
 */
export async function denyScope(
  audit: AuditRecorder,
  organizationId: string,
  actor: RequestActor,
  surface: string,
  attemptedScope: string,
  reason: string,
): Promise<never> {
  await audit.record(
    AnalyticsEvents.actionDenied({
      organizationId,
      actor: { actorType: 'ACCOUNT', actorAccountId: actor.accountId },
      surface,
      attemptedScope,
      reason,
      correlationId: actor.correlationId,
    }),
  );
  throw new AppException(
    HttpStatus.FORBIDDEN,
    'ANALYTICS_SCOPE_DENIED',
    'You are not permitted to view this analytics scope',
  );
}
