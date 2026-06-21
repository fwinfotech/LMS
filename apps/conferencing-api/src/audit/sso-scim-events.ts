import type { AuditEventInput, OrgRole } from '@repo/conferencing-domain';

/**
 * T009 (feature 032) — typed PII-free sso.* / scim.* audit-event constructors. Mirrors
 * integration-events.ts / identity-access-events.ts: parameter shapes carry FACTS / ids /
 * mapped role / a sha256 `assertionDigest` ONLY — NEVER an assertion body, an email-as-
 * payload-key, a SCIM bearer secret, or IdP signing metadata (FR-008/SC-004). The
 * `externalId` (an IdP-opaque provisioning key, not an email) is the only subject reference
 * a SCIM event carries. Every event flows through the UNCHANGED AuditRecorder.record(event, tx)
 * in the SAME transaction as the state change — no unaudited path, no parallel store. They
 * consume the shared SSO_SCIM_ACTIONS catalog (registered in the recorder allow-list) — they
 * do not re-declare it.
 *
 * Actor: ACCOUNT = an Owner/Admin-driven config write (the sso.connection_* and the
 * group_mapping_set actions); SYSTEM = a JIT login / SCIM provisioning on the @Public
 * boundary (no human session) + every denial (sso.login_denied / scim.request_rejected).
 */

type Actor = { actorType: 'ACCOUNT'; actorAccountId: string } | { actorType: 'SYSTEM' };

function ssoEvent(
  action: AuditEventInput['action'],
  p: {
    organizationId: string | null;
    actor: Actor;
    targetType: string;
    targetId: string;
    correlationId: string;
  },
  extra: Partial<AuditEventInput> = {},
): AuditEventInput {
  const actorFields =
    p.actor.actorType === 'ACCOUNT'
      ? { actorType: 'ACCOUNT' as const, actorAccountId: p.actor.actorAccountId }
      : { actorType: 'SYSTEM' as const };
  return {
    organizationId: p.organizationId,
    ...actorFields,
    action,
    targetType: p.targetType,
    targetId: p.targetId,
    correlationId: p.correlationId,
    ...extra,
  };
}

export const SsoScimEvents = {
  // --- SSO config writes (Owner/Admin → SsoConnection) ------------------------

  /** An SSO connection created. boundDomain + protocol + defaultRole facts; NO IdP secret. */
  connectionCreated: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    connectionId: string;
    protocol: string;
    boundDomain: string;
    defaultRole: OrgRole;
  }): AuditEventInput =>
    ssoEvent(
      'sso.connection_created',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'SsoConnection',
        targetId: p.connectionId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          protocol: p.protocol,
          boundDomain: p.boundDomain,
          defaultRole: p.defaultRole,
          status: 'ENABLED',
        },
      },
    ),

  /** An SSO connection updated (default role / IdP config / SCIM-token issuance). before/after facts. */
  connectionUpdated: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    connectionId: string;
    oldValue: Record<string, unknown>;
    newValue: Record<string, unknown>;
  }): AuditEventInput =>
    ssoEvent(
      'sso.connection_updated',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'SsoConnection',
        targetId: p.connectionId,
        correlationId: p.correlationId,
      },
      { oldValue: p.oldValue, newValue: p.newValue },
    ),

  /** An SSO connection disabled (releases the domain; both JIT + SCIM default-deny). */
  connectionDisabled: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    connectionId: string;
  }): AuditEventInput =>
    ssoEvent(
      'sso.connection_disabled',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'SsoConnection',
        targetId: p.connectionId,
        correlationId: p.correlationId,
      },
      { oldValue: { status: 'ENABLED' }, newValue: { status: 'DISABLED' } },
    ),

  /** A group→role mapping set/updated/deleted. idpGroup + mappedRole facts (NEVER OWNER). */
  groupMappingSet: (p: {
    organizationId: string;
    actorAccountId: string;
    correlationId: string;
    connectionId: string;
    idpGroup: string;
    mappedRole: OrgRole | null;
    deleted?: boolean;
  }): AuditEventInput =>
    ssoEvent(
      'sso.group_mapping_set',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'ACCOUNT', actorAccountId: p.actorAccountId },
        targetType: 'SsoConnection',
        targetId: p.connectionId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          idpGroup: p.idpGroup,
          mappedRole: p.mappedRole,
          deleted: p.deleted === true,
        },
      },
    ),

  // --- JIT login (SYSTEM — the @Public boundary, no human session) ------------

  /** A verified JIT login provisioned/refreshed a membership at the mapped role. assertionDigest only. */
  loginSucceeded: (p: {
    organizationId: string;
    correlationId: string;
    connectionId: string;
    accountId: string;
    mappedRole: OrgRole;
    assertionDigest: string;
  }): AuditEventInput =>
    ssoEvent(
      'sso.login_succeeded',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'SsoConnection',
        targetId: p.connectionId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          accountId: p.accountId,
          mappedRole: p.mappedRole,
          assertionDigest: p.assertionDigest,
        },
      },
    ),

  /**
   * A JIT login refused (verification / domain mismatch / single-active-org conflict /
   * disabled connection). PII-FREE reason code only — NEVER the asserted email or body.
   * Recorded org-less when the connection cannot be resolved.
   */
  loginDenied: (p: {
    organizationId: string | null;
    correlationId: string;
    connectionId: string | null;
    reason: string;
  }): AuditEventInput =>
    ssoEvent(
      'sso.login_denied',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'SsoConnection',
        targetId: p.connectionId ?? 'unresolved',
        correlationId: p.correlationId,
      },
      { organizationId: p.organizationId, newValue: { reason: p.reason } },
    ),

  /** A JIT find-or-create Account (the IdP vouches the org-bound email → emailVerifiedAt=now). */
  userProvisioned: (p: {
    organizationId: string;
    correlationId: string;
    connectionId: string;
    accountId: string;
    created: boolean;
  }): AuditEventInput =>
    ssoEvent(
      'sso.user_provisioned',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'Account',
        targetId: p.accountId,
        correlationId: p.correlationId,
      },
      { newValue: { connectionId: p.connectionId, created: p.created } },
    ),

  /** The JIT membership created/refreshed at the mapped role. */
  userRoleMapped: (p: {
    organizationId: string;
    correlationId: string;
    membershipId: string;
    accountId: string;
    mappedRole: OrgRole;
    created: boolean;
  }): AuditEventInput =>
    ssoEvent(
      'sso.user_role_mapped',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'Membership',
        targetId: p.membershipId,
        correlationId: p.correlationId,
      },
      {
        newValue: {
          accountId: p.accountId,
          role: p.mappedRole,
          created: p.created,
        },
      },
    ),

  // --- SCIM provisioning (SYSTEM — the @Public bearer boundary) ----------------

  /** A SCIM user provisioned (POST/PUT create). externalId reference only — NEVER an email-as-key. */
  scimUserProvisioned: (p: {
    organizationId: string;
    correlationId: string;
    connectionId: string;
    scimUserId: string;
    externalId: string;
  }): AuditEventInput =>
    ssoEvent(
      'scim.user_provisioned',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'ScimUser',
        targetId: p.scimUserId,
        correlationId: p.correlationId,
      },
      { newValue: { connectionId: p.connectionId, externalId: p.externalId } },
    ),

  /** A SCIM user updated (PATCH/PUT — non-deprovision). before/after active flag. */
  scimUserUpdated: (p: {
    organizationId: string;
    correlationId: string;
    scimUserId: string;
    externalId: string;
    oldValue: Record<string, unknown>;
    newValue: Record<string, unknown>;
  }): AuditEventInput =>
    ssoEvent(
      'scim.user_updated',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'ScimUser',
        targetId: p.scimUserId,
        correlationId: p.correlationId,
      },
      { oldValue: p.oldValue, newValue: { externalId: p.externalId, ...p.newValue } },
    ),

  /** A SCIM deprovision (active=false/DELETE) → membership REVOKED + all sessions revoked. */
  scimUserDeprovisioned: (p: {
    organizationId: string;
    correlationId: string;
    scimUserId: string;
    externalId: string;
    membershipRevoked: boolean;
    sessionsRevoked: number;
  }): AuditEventInput =>
    ssoEvent(
      'scim.user_deprovisioned',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'ScimUser',
        targetId: p.scimUserId,
        correlationId: p.correlationId,
      },
      {
        oldValue: { active: true },
        newValue: {
          active: false,
          externalId: p.externalId,
          membershipRevoked: p.membershipRevoked,
          sessionsRevoked: p.sessionsRevoked,
        },
      },
    ),

  /**
   * A SCIM request rejected on the @Public boundary (bad/missing bearer, non-ENABLED
   * connection, malformed payload, provisioning disabled). PII-free reason code only.
   * Recorded org-less when the connection cannot be resolved from the bearer.
   */
  scimRequestRejected: (p: {
    organizationId: string | null;
    correlationId: string;
    connectionId: string | null;
    reason: string;
  }): AuditEventInput =>
    ssoEvent(
      'scim.request_rejected',
      {
        organizationId: p.organizationId,
        actor: { actorType: 'SYSTEM' },
        targetType: 'SsoConnection',
        targetId: p.connectionId ?? 'unresolved',
        correlationId: p.correlationId,
      },
      { organizationId: p.organizationId, newValue: { reason: p.reason } },
    ),
} as const;

export type SsoScimEventConstructors = typeof SsoScimEvents;
