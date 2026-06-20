/**
 * The organization sign-in policy resolved from the 006 POLICY_CATALOG keys this feature adds (040
 * FR-011/012/013/015). Pure: no I/O. Carries the grace-window math the SignInPolicyService enforces at
 * the authentication boundary. Defaults preserve current behaviour — nothing is required until an admin
 * opts in.
 */
export type SocialProvider = 'google' | 'microsoft';
export const SOCIAL_PROVIDERS: readonly SocialProvider[] = ['google', 'microsoft'];
export const isSocialProvider = (v: string): v is SocialProvider =>
  (SOCIAL_PROVIDERS as readonly string[]).includes(v);

export type JitMode = 'disabled' | 'domain_allowlist' | 'any';

export interface SignInPolicyValues {
  readonly ssoRequired: boolean;
  readonly mfaRequired: boolean;
  readonly permittedSocial: ReadonlySet<SocialProvider>;
  readonly jitMode: JitMode;
  readonly jitEmailDomains: readonly string[];
  readonly ssoGracePeriodDays: number;
  readonly mfaEnrollmentGraceDays: number;
  /**
   * When the org's MFA requirement became effective — the anchor the enrollment grace counts from
   * (FR-012). When absent, the requirement is treated as effective from epoch 0 (i.e. the grace is already
   * elapsed) so an org that turned MFA on without recording a start fails CLOSED for members without a
   * factor, rather than silently never enforcing.
   */
  readonly mfaRequiredSince: Date;
}

export class SignInPolicy {
  private constructor(private readonly v: SignInPolicyValues) {}

  /** Resolve from a raw policy map (string values as stored in 006). Unknown/missing keys fall to safe defaults. */
  static fromPolicies(policies: Readonly<Record<string, string>>): SignInPolicy {
    const permitted = new Set<SocialProvider>();
    for (const token of splitList(policies.permittedSocial)) {
      if (isSocialProvider(token)) permitted.add(token);
    }
    return new SignInPolicy({
      ssoRequired: policies.ssoRequired === 'true',
      mfaRequired: policies.mfaRequired === 'true',
      permittedSocial: permitted,
      jitMode: 'domain_allowlist',
      jitEmailDomains: splitList(policies.jitEmailDomains).map((d) => d.toLowerCase()),
      ssoGracePeriodDays: toInt(policies.ssoGracePeriodDays, 0),
      mfaEnrollmentGraceDays: toInt(policies.mfaEnrollmentGraceDays, 7),
      mfaRequiredSince: toDate(policies.mfaRequiredSince),
    });
  }

  get ssoRequired(): boolean {
    return this.v.ssoRequired;
  }
  get mfaRequired(): boolean {
    return this.v.mfaRequired;
  }
  get jitEmailDomains(): readonly string[] {
    return this.v.jitEmailDomains;
  }
  get mfaEnrollmentGraceDays(): number {
    return this.v.mfaEnrollmentGraceDays;
  }
  get ssoGracePeriodDays(): number {
    return this.v.ssoGracePeriodDays;
  }
  get mfaRequiredSince(): Date {
    return this.v.mfaRequiredSince;
  }

  /** Whether a given social provider is permit-listed for this org (FR-013). */
  isSocialPermitted(provider: SocialProvider): boolean {
    return this.v.permittedSocial.has(provider);
  }

  /**
   * Whether JIT creation is allowed for an asserted email domain (FR-015). The allow-list is the source of
   * truth: an EMPTY allow-list disables JIT entirely (sign-in refused for an unmatched identity); a
   * non-empty list permits only those verified domains.
   */
  jitAllowedForDomain(domain: string): boolean {
    if (this.v.jitEmailDomains.length === 0) return false;
    return this.v.jitEmailDomains.includes(domain.toLowerCase());
  }

  /**
   * Whether MFA-required enforcement should BLOCK protected actions now, given when the requirement became
   * effective (the org enabled it / the member first signed in under it). Members get a bounded enrollment
   * grace window after which protected actions are blocked until they enroll (FR-012). Returns false while
   * within the grace window or when MFA is not required.
   */
  mfaEnforcedNow(graceStartedAt: Date, now: Date): boolean {
    if (!this.v.mfaRequired) return false;
    const graceEndsAt =
      graceStartedAt.getTime() + this.v.mfaEnrollmentGraceDays * 24 * 60 * 60 * 1000;
    return now.getTime() >= graceEndsAt;
  }

  /**
   * Whether the org's MFA requirement BLOCKS a member with no active factor right now, using the policy's
   * own `mfaRequiredSince` anchor + the enrollment grace (FR-012). Used by the sign-in step-up coordinator
   * to decide between "block until enrolled" (past grace) and "let them in this once" (within grace).
   */
  mfaRequiredEnforcedNow(now: Date): boolean {
    return this.mfaEnforcedNow(this.v.mfaRequiredSince, now);
  }

  /**
   * Whether SSO-required should BLOCK the password path now. Default grace is 0 (effective at the next
   * authentication boundary); a positive grace defers blocking by that many days (FR-011/012).
   */
  ssoEnforcedNow(graceStartedAt: Date, now: Date): boolean {
    if (!this.v.ssoRequired) return false;
    const graceEndsAt = graceStartedAt.getTime() + this.v.ssoGracePeriodDays * 24 * 60 * 60 * 1000;
    return now.getTime() >= graceEndsAt;
  }
}

const splitList = (raw: string | undefined): string[] =>
  (raw ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

const toInt = (raw: string | undefined, fallback: number): number => {
  const n = Number(raw);
  return Number.isInteger(n) && n >= 0 ? n : fallback;
};

// Parse the stored MFA-required-since timestamp. An absent/invalid value → epoch 0 (grace already elapsed),
// so a misconfigured "MFA required" org fails CLOSED rather than never enforcing.
const toDate = (raw: string | undefined): Date => {
  if (raw === undefined || raw.trim().length === 0) return new Date(0);
  const t = Date.parse(raw);
  return Number.isNaN(t) ? new Date(0) : new Date(t);
};
