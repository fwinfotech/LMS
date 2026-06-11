import type { AuditEventInput } from '@repo/shared';

/**
 * T018 — typed event constructors for the full FR-040 action catalog
 * (data-model.md). The parameter shapes structurally exclude credentials,
 * secrets, tokens, and session identifiers (FR-043): only ids, emails,
 * roles, reasons, timestamps and counts can flow into an event payload.
 *
 * Org-stamping rule (data-model.md): constructors that concern a member
 * identity (lockout, password, MFA, sessions) leave `organizationId`
 * undefined — the AuditRecorder resolves the actor's ACTIVE membership at
 * record time so those events appear in US7's org-scoped history.
 * `organizationId: null` is reserved for events that are explicitly
 * account-level when no membership exists.
 */

interface Ctx {
  correlationId: string;
}

const account = (
  action: AuditEventInput['action'],
  p: { accountId: string } & Ctx,
  extra: Partial<AuditEventInput> = {},
): AuditEventInput => ({
  actorType: 'ACCOUNT',
  actorAccountId: p.accountId,
  action,
  targetType: 'Account',
  targetId: p.accountId,
  correlationId: p.correlationId,
  ...extra,
});

export const IdentityEvents = {
  // --- Accounts & sessions (FR-001..FR-006) -------------------------------
  accountCreated: (p: { accountId: string; email: string } & Ctx) =>
    account('account.created', p, { newValue: { email: p.email } }),

  accountEmailVerified: (p: { accountId: string } & Ctx) =>
    account('account.email_verified', p),

  accountEmailChangeRequested: (
    p: { accountId: string; newEmail: string } & Ctx,
  ) =>
    account('account.email_change_requested', p, {
      newValue: { email: p.newEmail },
    }),

  accountEmailChanged: (
    p: { accountId: string; oldEmail: string; newEmail: string } & Ctx,
  ) =>
    account('account.email_changed', p, {
      oldValue: { email: p.oldEmail },
      newValue: { email: p.newEmail },
    }),

  signinSucceeded: (p: { accountId: string } & Ctx) =>
    account('account.signin_succeeded', p),

  signinFailed: (p: { accountId: string; failedCount: number } & Ctx) =>
    account('account.signin_failed', p, {
      newValue: { failedCount: p.failedCount },
    }),

  signedOut: (p: { accountId: string } & Ctx) =>
    account('account.signed_out', p),

  lockedOut: (p: { accountId: string; lockedUntil: Date } & Ctx) =>
    account('account.locked_out', p, {
      newValue: { lockedUntil: p.lockedUntil.toISOString() },
    }),

  passwordChanged: (p: { accountId: string } & Ctx) =>
    account('account.password_changed', p),

  passwordResetRequested: (p: { accountId: string } & Ctx) =>
    account('account.password_reset_requested', p),

  passwordResetCompleted: (p: { accountId: string } & Ctx) =>
    account('account.password_reset_completed', p),

  accountExported: (p: { accountId: string } & Ctx) =>
    account('account.exported', p),

  accountErased: (p: { accountId: string } & Ctx) =>
    account('account.erased', p),

  /** FR-042 — profile correction with old/new values. */
  accountProfileCorrected: (
    p: { accountId: string; oldDisplayName: string; newDisplayName: string } & Ctx,
  ) =>
    account('account.profile_corrected', p, {
      oldValue: { displayName: p.oldDisplayName },
      newValue: { displayName: p.newDisplayName },
    }),

  termsAccepted: (p: { accountId: string; termsVersion: string } & Ctx) =>
    account('terms.accepted', p, {
      newValue: { termsVersion: p.termsVersion },
    }),

  /** No session identifiers in payloads (FR-043) — reason + count only. */
  sessionRevoked: (
    p: { accountId: string; reason: string; count?: number } & Ctx,
  ) =>
    account('session.revoked', p, {
      newValue: { reason: p.reason, ...(p.count !== undefined ? { count: p.count } : {}) },
    }),

  sessionReuseDetected: (p: { accountId: string } & Ctx) =>
    account('session.reuse_detected', p),

  // --- MFA (FR-027..FR-033) -------------------------------------------------
  mfaEnrollmentStarted: (p: { accountId: string } & Ctx) =>
    account('mfa.enrollment_started', p),

  mfaEnrolled: (p: { accountId: string } & Ctx) => account('mfa.enrolled', p),

  mfaChallengeSucceeded: (p: { accountId: string } & Ctx) =>
    account('mfa.challenge_succeeded', p),

  mfaChallengeFailed: (p: { accountId: string } & Ctx) =>
    account('mfa.challenge_failed', p),

  mfaRecoveryCodeUsed: (p: { accountId: string } & Ctx) =>
    account('mfa.recovery_code_used', p),

  mfaRecoveryCodesRegenerated: (p: { accountId: string } & Ctx) =>
    account('mfa.recovery_codes_regenerated', p),

  mfaReset: (
    p: {
      actorAccountId: string;
      targetAccountId: string;
      organizationId?: string;
    } & Ctx,
  ): AuditEventInput => ({
    actorType: 'ACCOUNT',
    actorAccountId: p.actorAccountId,
    action: 'mfa.reset',
    targetType: 'Account',
    targetId: p.targetAccountId,
    correlationId: p.correlationId,
    ...(p.organizationId !== undefined
      ? { organizationId: p.organizationId }
      : {}),
  }),

  // --- Organizations (FR-007..FR-017) ---------------------------------------
  orgCreated: (
    p: { accountId: string; organizationId: string; name: string } & Ctx,
  ): AuditEventInput => ({
    organizationId: p.organizationId,
    actorType: 'ACCOUNT',
    actorAccountId: p.accountId,
    action: 'org.created',
    targetType: 'Organization',
    targetId: p.organizationId,
    newValue: { name: p.name },
    correlationId: p.correlationId,
  }),

  orgSettingsUpdated: (
    p: {
      actorAccountId: string;
      organizationId: string;
      oldValue: Record<string, unknown>;
      newValue: Record<string, unknown>;
    } & Ctx,
  ): AuditEventInput => ({
    organizationId: p.organizationId,
    actorType: 'ACCOUNT',
    actorAccountId: p.actorAccountId,
    action: 'org.settings_updated',
    targetType: 'Organization',
    targetId: p.organizationId,
    oldValue: p.oldValue,
    newValue: p.newValue,
    correlationId: p.correlationId,
  }),

  orgDomainAdded: (
    p: {
      actorAccountId: string;
      organizationId: string;
      domain: string;
      oldDomains: readonly string[];
      newDomains: readonly string[];
    } & Ctx,
  ): AuditEventInput => ({
    organizationId: p.organizationId,
    actorType: 'ACCOUNT',
    actorAccountId: p.actorAccountId,
    action: 'org.domain_added',
    targetType: 'Organization',
    targetId: p.organizationId,
    oldValue: { domains: [...p.oldDomains] },
    newValue: { domains: [...p.newDomains], added: p.domain },
    correlationId: p.correlationId,
  }),

  orgDomainRemoved: (
    p: {
      actorAccountId: string;
      organizationId: string;
      domain: string;
      oldDomains: readonly string[];
      newDomains: readonly string[];
    } & Ctx,
  ): AuditEventInput => ({
    organizationId: p.organizationId,
    actorType: 'ACCOUNT',
    actorAccountId: p.actorAccountId,
    action: 'org.domain_removed',
    targetType: 'Organization',
    targetId: p.organizationId,
    oldValue: { domains: [...p.oldDomains] },
    newValue: { domains: [...p.newDomains], removed: p.domain },
    correlationId: p.correlationId,
  }),

  // --- Memberships (FR-009/FR-011/FR-016) -----------------------------------
  membershipRoleChanged: (
    p: {
      actorAccountId: string;
      organizationId: string;
      membershipId: string;
      targetAccountId: string;
      oldRole: string;
      newRole: string;
    } & Ctx,
  ): AuditEventInput => ({
    organizationId: p.organizationId,
    actorType: 'ACCOUNT',
    actorAccountId: p.actorAccountId,
    action: 'membership.role_changed',
    targetType: 'Membership',
    targetId: p.membershipId,
    oldValue: { role: p.oldRole, accountId: p.targetAccountId },
    newValue: { role: p.newRole, accountId: p.targetAccountId },
    correlationId: p.correlationId,
  }),

  membershipRevoked: (
    p: {
      actorAccountId: string;
      organizationId: string;
      membershipId: string;
      targetAccountId: string;
      roleHeld: string;
    } & Ctx,
  ): AuditEventInput => ({
    organizationId: p.organizationId,
    actorType: 'ACCOUNT',
    actorAccountId: p.actorAccountId,
    action: 'membership.revoked',
    targetType: 'Membership',
    targetId: p.membershipId,
    oldValue: { role: p.roleHeld, accountId: p.targetAccountId },
    correlationId: p.correlationId,
  }),

  membershipLeft: (
    p: {
      accountId: string;
      organizationId: string;
      membershipId: string;
      roleHeld: string;
    } & Ctx,
  ): AuditEventInput => ({
    organizationId: p.organizationId,
    actorType: 'ACCOUNT',
    actorAccountId: p.accountId,
    action: 'membership.left',
    targetType: 'Membership',
    targetId: p.membershipId,
    oldValue: { role: p.roleHeld, accountId: p.accountId },
    correlationId: p.correlationId,
  }),

  // --- Invitations (FR-018..FR-023) ------------------------------------------
  invitationCreated: (
    p: {
      actorAccountId: string;
      organizationId: string;
      invitationId: string;
      email: string;
      role: string;
      expiresAt: Date;
    } & Ctx,
  ): AuditEventInput => ({
    organizationId: p.organizationId,
    actorType: 'ACCOUNT',
    actorAccountId: p.actorAccountId,
    action: 'invitation.created',
    targetType: 'Invitation',
    targetId: p.invitationId,
    newValue: {
      email: p.email,
      role: p.role,
      status: 'PENDING',
      expiresAt: p.expiresAt.toISOString(),
    },
    correlationId: p.correlationId,
  }),

  invitationSuperseded: (
    p: {
      actorAccountId: string;
      organizationId: string;
      invitationId: string;
      supersededById: string;
      email: string;
    } & Ctx,
  ): AuditEventInput => ({
    organizationId: p.organizationId,
    actorType: 'ACCOUNT',
    actorAccountId: p.actorAccountId,
    action: 'invitation.superseded',
    targetType: 'Invitation',
    targetId: p.invitationId,
    oldValue: { status: 'PENDING', email: p.email },
    newValue: { status: 'SUPERSEDED', supersededById: p.supersededById },
    correlationId: p.correlationId,
  }),

  invitationRevoked: (
    p: {
      actorAccountId: string;
      organizationId: string;
      invitationId: string;
      email: string;
      role: string;
    } & Ctx,
  ): AuditEventInput => ({
    organizationId: p.organizationId,
    actorType: 'ACCOUNT',
    actorAccountId: p.actorAccountId,
    action: 'invitation.revoked',
    targetType: 'Invitation',
    targetId: p.invitationId,
    oldValue: { status: 'PENDING', email: p.email, role: p.role },
    newValue: { status: 'REVOKED' },
    correlationId: p.correlationId,
  }),

  /** Emitted by the expiry sweeper (SYSTEM actor, research R12). */
  invitationExpired: (
    p: { organizationId: string; invitationId: string } & Ctx,
  ): AuditEventInput => ({
    organizationId: p.organizationId,
    actorType: 'SYSTEM',
    action: 'invitation.expired',
    targetType: 'Invitation',
    targetId: p.invitationId,
    oldValue: { status: 'PENDING' },
    newValue: { status: 'EXPIRED' },
    correlationId: p.correlationId,
  }),

  invitationAccepted: (
    p: {
      actorAccountId: string;
      organizationId: string;
      invitationId: string;
      role: string;
    } & Ctx,
  ): AuditEventInput => ({
    organizationId: p.organizationId,
    actorType: 'ACCOUNT',
    actorAccountId: p.actorAccountId,
    action: 'invitation.accepted',
    targetType: 'Invitation',
    targetId: p.invitationId,
    oldValue: { status: 'PENDING' },
    newValue: { status: 'ACCEPTED', role: p.role },
    correlationId: p.correlationId,
  }),

  invitationAcceptanceRefused: (
    p: {
      organizationId: string;
      invitationId: string;
      reason: string;
      actorAccountId?: string;
    } & Ctx,
  ): AuditEventInput => ({
    organizationId: p.organizationId,
    actorType: 'ACCOUNT',
    actorAccountId: p.actorAccountId ?? null,
    action: 'invitation.acceptance_refused',
    targetType: 'Invitation',
    targetId: p.invitationId,
    newValue: { reason: p.reason },
    correlationId: p.correlationId,
  }),

  /** FR-024/FR-026 — rejected at creation by the domain restriction. */
  invitationRejectedDomain: (
    p: {
      actorAccountId: string;
      organizationId: string;
      email: string;
      allowedDomains: readonly string[];
    } & Ctx,
  ): AuditEventInput => ({
    organizationId: p.organizationId,
    actorType: 'ACCOUNT',
    actorAccountId: p.actorAccountId,
    action: 'invitation.rejected_domain',
    targetType: 'Organization',
    targetId: p.organizationId,
    newValue: { email: p.email, allowedDomains: [...p.allowedDomains] },
    correlationId: p.correlationId,
  }),

  // --- Guests (FR-034..FR-039) -------------------------------------------------
  guestAuthorizationCreated: (
    p: {
      actorAccountId: string;
      organizationId: string;
      authorizationId: string;
      meetingRef: string;
      expiresAt: Date;
    } & Ctx,
  ): AuditEventInput => ({
    organizationId: p.organizationId,
    actorType: 'ACCOUNT',
    actorAccountId: p.actorAccountId,
    action: 'guest.authorization_created',
    targetType: 'GuestJoinAuthorization',
    targetId: p.authorizationId,
    newValue: {
      meetingRef: p.meetingRef,
      expiresAt: p.expiresAt.toISOString(),
    },
    correlationId: p.correlationId,
  }),

  guestAuthorizationRevoked: (
    p: {
      actorAccountId: string;
      organizationId: string;
      authorizationId: string;
    } & Ctx,
  ): AuditEventInput => ({
    organizationId: p.organizationId,
    actorType: 'ACCOUNT',
    actorAccountId: p.actorAccountId,
    action: 'guest.authorization_revoked',
    targetType: 'GuestJoinAuthorization',
    targetId: p.authorizationId,
    correlationId: p.correlationId,
  }),

  guestIdentified: (
    p: {
      organizationId: string;
      guestId: string;
      authorizationId: string;
      meetingRef: string;
      displayName: string;
    } & Ctx,
  ): AuditEventInput => ({
    organizationId: p.organizationId,
    actorType: 'GUEST',
    actorGuestId: p.guestId,
    action: 'guest.identified',
    targetType: 'GuestIdentity',
    targetId: p.guestId,
    newValue: {
      displayName: p.displayName,
      meetingRef: p.meetingRef,
      joinAuthorizationId: p.authorizationId,
      kind: 'guest',
    },
    correlationId: p.correlationId,
  }),

  guestRejoined: (
    p: { organizationId: string; guestId: string; meetingRef: string } & Ctx,
  ): AuditEventInput => ({
    organizationId: p.organizationId,
    actorType: 'GUEST',
    actorGuestId: p.guestId,
    action: 'guest.rejoined',
    targetType: 'GuestIdentity',
    targetId: p.guestId,
    newValue: { meetingRef: p.meetingRef, kind: 'guest' },
    correlationId: p.correlationId,
  }),

  /** FR-037 — refused entry; no guest identity exists, so no guest id. */
  guestEntryRefused: (
    p: {
      organizationId: string | null;
      authorizationId: string | null;
      reason: string;
    } & Ctx,
  ): AuditEventInput => ({
    organizationId: p.organizationId,
    actorType: 'GUEST',
    action: 'guest.entry_refused',
    targetType: p.authorizationId !== null ? 'GuestJoinAuthorization' : null,
    targetId: p.authorizationId,
    newValue: { reason: p.reason },
    correlationId: p.correlationId,
  }),

  /** Org-mediated guest erasure (FR-042; HTTP surface arrives with 014). */
  guestErased: (
    p: {
      actorAccountId: string;
      organizationId: string;
      guestId: string;
    } & Ctx,
  ): AuditEventInput => ({
    organizationId: p.organizationId,
    actorType: 'ACCOUNT',
    actorAccountId: p.actorAccountId,
    action: 'guest.erased',
    targetType: 'GuestIdentity',
    targetId: p.guestId,
    correlationId: p.correlationId,
  }),

  // --- Access control (FR-013) ---------------------------------------------------
  accessDenied: (
    p: {
      actorAccountId: string;
      organizationId?: string | null;
      attempted: string;
      reason: string;
      targetType?: string;
      targetId?: string;
    } & Ctx,
  ): AuditEventInput => ({
    actorType: 'ACCOUNT',
    actorAccountId: p.actorAccountId,
    action: 'access.denied',
    targetType: p.targetType ?? null,
    targetId: p.targetId ?? null,
    newValue: { attempted: p.attempted, reason: p.reason },
    correlationId: p.correlationId,
    ...(p.organizationId !== undefined
      ? { organizationId: p.organizationId }
      : {}),
  }),

  memberPasswordResetForced: (
    p: {
      actorAccountId: string;
      organizationId: string;
      membershipId: string;
      targetAccountId: string;
    } & Ctx,
  ): AuditEventInput => ({
    organizationId: p.organizationId,
    actorType: 'ACCOUNT',
    actorAccountId: p.actorAccountId,
    action: 'member.password_reset_forced',
    targetType: 'Membership',
    targetId: p.membershipId,
    newValue: { accountId: p.targetAccountId },
    correlationId: p.correlationId,
  }),
} as const;

export type IdentityEventConstructors = typeof IdentityEvents;
