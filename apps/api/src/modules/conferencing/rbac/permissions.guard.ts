import { type CanActivate, type ExecutionContext, HttpStatus, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  MFA_REQUIRED_ROLES,
  type OrgRole,
  type Permission,
  PRIVILEGED_PERMISSIONS,
  ROLE_PERMISSIONS,
} from '@repo/conferencing-domain';

import { AuditRecorder } from '../audit/audit-recorder.service';
import { IdentityEvents } from '../audit/identity-access-events';
import { AppException } from '../common/app.exception';
import { IS_PUBLIC_KEY } from '../common/decorators/public.decorator';
import { IS_SELF_SERVICE_KEY } from '../common/decorators/self-service.decorator';
import { isConferencingRoute } from '../common/is-conferencing-route';
import type { ActorRequest } from '../common/request-actor';
import { IntegrationEvents } from '../integrations/integration-events';
import { ORG_SCOPED_KEY } from './org-scoped.decorator';
import { REQUIRE_PERMISSION_KEY } from './require-permission.decorator';

/**
 * T026 — global PermissionsGuard (after AuthGuard; research R8).
 *
 * Default-deny as MECHANISM: an authenticated, non-`@Public` route with no
 * `@RequirePermission` and no `@SelfService` marker is refused 403 — a
 * handler cannot be accidentally exposed (Article VI, US2-AS5).
 *
 * - `@OrgScoped` routes bind `:orgId`: no ACTIVE membership → 403
 *   NOT_IN_ORGANIZATION; membership in a different org → 404 (FR-010 —
 *   cross-tenant ids indistinguishable from nonexistent).
 * - Permission check against the FR-017 matrix (ROLE_PERMISSIONS).
 * - MFA gate (FR-028): privileged permissions are blocked with 403
 *   MFA_ENROLLMENT_REQUIRED until the Owner/Admin actor has MFA enabled.
 * - EVERY denial emits `access.denied` (actor, attempted permission, target,
 *   correlation id) before the response leaves (FR-013).
 */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly audit: AuditRecorder,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<ActorRequest>();
    // M4 fold: scope this VideoMeet global guard to conferencing routes only.
    if (!isConferencingRoute(request)) return true;

    const targets = [context.getHandler(), context.getClass()] as const;
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [...targets]);
    if (isPublic === true) return true;

    const actor = request.actor;
    if (actor === undefined) {
      // AuthGuard runs first; reaching here without an actor is a 401.
      throw new AppException(HttpStatus.UNAUTHORIZED, 'INVALID_TOKEN', 'Authentication required');
    }

    const isSelfService = this.reflector.getAllAndOverride<boolean>(IS_SELF_SERVICE_KEY, [
      ...targets,
    ]);
    const permission = this.reflector.getAllAndOverride<Permission>(REQUIRE_PERMISSION_KEY, [
      ...targets,
    ]);
    const orgScoped = this.reflector.getAllAndOverride<boolean>(ORG_SCOPED_KEY, [...targets]);

    const attempted = permission ?? `${request.method} ${request.route?.path ?? request.url}`;

    const deny = async (reason: string, exception: AppException): Promise<never> => {
      // Feature 019: a machine-credential denial records integration.access_denied
      // (the public-API no-escalation trail) instead of the human access.denied —
      // the synthetic account id is not a real account and would fail the recorder's
      // membership resolution. A human denial keeps the standard access.denied.
      if (actor.machine !== undefined && actor.membership !== null) {
        await this.audit.record(
          IntegrationEvents.accessDenied({
            organizationId: actor.membership.organizationId,
            credentialId: actor.machine.credentialId,
            attempted: String(attempted),
            reason,
            correlationId: actor.correlationId,
          }),
        );
      } else {
        await this.audit.record(
          IdentityEvents.accessDenied({
            actorAccountId: actor.accountId,
            organizationId: actor.membership?.organizationId ?? null,
            attempted,
            reason,
            correlationId: actor.correlationId,
          }),
        );
      }
      throw exception;
    };

    // Default-deny: no metadata at all → 403 (US2-AS5 mechanism).
    if (isSelfService !== true && permission === undefined) {
      return deny(
        'no_permission_metadata',
        new AppException(
          HttpStatus.FORBIDDEN,
          'PERMISSION_DENIED',
          'You are not permitted to perform this action',
          { details: { attempted } },
        ),
      );
    }

    // Org binding (404 for foreign org ids — FR-010).
    if (orgScoped === true) {
      const params = request.params as Record<string, string | undefined>;
      const orgId = params['orgId'];
      if (actor.membership === null) {
        return deny(
          'no_active_membership',
          new AppException(
            HttpStatus.FORBIDDEN,
            'NOT_IN_ORGANIZATION',
            'You are not a member of any organization',
          ),
        );
      }
      if (orgId === undefined || actor.membership.organizationId !== orgId) {
        return deny(
          'foreign_organization',
          new AppException(HttpStatus.NOT_FOUND, 'NOT_FOUND', 'Resource not found'),
        );
      }
      request.organizationId = actor.membership.organizationId;
    }

    if (permission === undefined) return true; // self-service route

    // Permission must come from an ACTIVE membership.
    if (actor.membership === null) {
      return deny(
        'no_active_membership',
        new AppException(
          HttpStatus.FORBIDDEN,
          'NOT_IN_ORGANIZATION',
          'You are not a member of any organization',
        ),
      );
    }

    const role = actor.membership.role as OrgRole;
    if (!ROLE_PERMISSIONS[role].has(permission)) {
      return deny(
        'permission_not_granted',
        new AppException(
          HttpStatus.FORBIDDEN,
          'PERMISSION_DENIED',
          'Your role does not permit this action',
          { details: { permission } },
        ),
      );
    }

    // Feature 019: a machine credential with a non-empty permissionSubset is FURTHER
    // narrowed — the attempted permission must ALSO be in the subset (never a
    // broadening). An out-of-subset op → 403 (no escalation, C5/FR-003).
    if (
      actor.machine !== undefined &&
      actor.machine.permissionSubset.length > 0 &&
      !actor.machine.permissionSubset.includes(permission)
    ) {
      return deny(
        'permission_not_in_subset',
        new AppException(
          HttpStatus.FORBIDDEN,
          'PERMISSION_DENIED',
          'This credential is not scoped for this action',
          { details: { permission } },
        ),
      );
    }

    // MFA gate (FR-028): privileged permissions need an enrolled Owner/Admin.
    if (
      PRIVILEGED_PERMISSIONS.has(permission) &&
      MFA_REQUIRED_ROLES.has(role) &&
      actor.account.mfaState !== 'ENABLED'
    ) {
      return deny(
        'mfa_enrollment_required',
        new AppException(
          HttpStatus.FORBIDDEN,
          'MFA_ENROLLMENT_REQUIRED',
          'Enroll multi-factor authentication to perform privileged actions',
          { details: { permission } },
        ),
      );
    }

    return true;
  }
}
