/**
 * Audit recording port (FR-040, research R10).
 *
 * Feature 001 ships this interface plus a Postgres-backed implementation in
 * apps/api (append-only by convention). Feature 009 replaces the storage with
 * the hash-chained tamper-evident backbone WITHOUT changing this contract,
 * so no event emitted before 009 lands is lost or reshaped (recorded
 * Article XIV exception in specs/001-identity-orgs-access/plan.md).
 */

/** FR-040 — the full identity/access event-action catalog. */
export const IDENTITY_ACCESS_ACTIONS = [
  'account.created',
  'account.email_verified',
  'account.email_change_requested',
  'account.email_changed',
  'account.signin_succeeded',
  'account.signin_failed',
  'account.signed_out',
  'account.locked_out',
  'account.password_changed',
  'account.password_reset_requested',
  'account.password_reset_completed',
  'account.exported',
  'account.erased',
  // Additive catalog extension (recorded decision): FR-042 "correction of
  // profile data" must be audited with old/new values; the FR-040 enumeration
  // had no action for it.
  'account.profile_corrected',
  'terms.accepted',
  'session.revoked',
  'session.reuse_detected',
  'mfa.enrollment_started',
  'mfa.enrolled',
  'mfa.challenge_succeeded',
  'mfa.challenge_failed',
  'mfa.recovery_code_used',
  'mfa.recovery_codes_regenerated',
  'mfa.reset',
  'org.created',
  'org.settings_updated',
  'org.domain_added',
  'org.domain_removed',
  'membership.role_changed',
  'membership.revoked',
  'membership.left',
  'invitation.created',
  'invitation.superseded',
  'invitation.revoked',
  'invitation.expired',
  'invitation.accepted',
  'invitation.acceptance_refused',
  'invitation.rejected_domain',
  'guest.authorization_created',
  'guest.authorization_revoked',
  'guest.identified',
  'guest.rejoined',
  'guest.entry_refused',
  'guest.erased',
  'access.denied',
  'member.password_reset_forced',
] as const;

export type IdentityAccessAction = (typeof IDENTITY_ACCESS_ACTIONS)[number];

export type AuditActorKind = 'ACCOUNT' | 'GUEST' | 'SYSTEM';

/**
 * One audit event. Payload rule (FR-043): `oldValue`/`newValue` never contain
 * credentials, secrets, tokens, or session identifiers — enforced by the
 * typed event constructors in the API's AuditModule.
 */
export interface AuditEventInput {
  /**
   * Org scope. Omit/undefined = resolve from the actor's/target's ACTIVE
   * membership at record time; null = explicitly account-level (no org).
   */
  organizationId?: string | null;
  actorType: AuditActorKind;
  actorAccountId?: string | null;
  actorGuestId?: string | null;
  action: IdentityAccessAction;
  targetType?: string | null;
  targetId?: string | null;
  oldValue?: Readonly<Record<string, unknown>> | null;
  newValue?: Readonly<Record<string, unknown>> | null;
  correlationId: string;
}

/** The recording interface every feature emits through (Article XIV). */
export interface AuditPort {
  record(event: AuditEventInput): Promise<void>;
}
