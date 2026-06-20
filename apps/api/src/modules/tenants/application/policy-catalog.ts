import { PolicyOutOfBoundsError } from '../domain/errors';

/**
 * A policy spec. Most policies are a bounded string enum (`allowed`). Two extension kinds were added for
 * 036's minor protections: `numericMin` (a raise-only integer floor, e.g. minorAgeThreshold >= 18) and
 * `commaList` (an add-only free list of tokens, e.g. extra minor-banned categories).
 */
export interface PolicySpec {
  readonly default: string;
  /** Bounded string-enum allow-list (the common case). */
  readonly allowed?: readonly string[];
  /** Integer floor — the value must parse to an integer >= this (raise-only). */
  readonly numericMin?: number;
  /** Free comma-separated list of tokens (add-only); any token shape is accepted. */
  readonly commaList?: true;
}

/** Platform-defined catalog of organization-configurable policies (clarify answer for FR-007). */
export const POLICY_CATALOG: Record<string, PolicySpec> = {
  selfSignupAllowed: { allowed: ['true', 'false'], default: 'false' },
  defaultMemberRole: { allowed: ['learner', 'instructor'], default: 'learner' },
  brandingOverrideAllowed: { allowed: ['true', 'false'], default: 'true' },
  // 036 minor & guardian consent:
  minorAgeThreshold: { numericMin: 18, default: '18' }, // raise-only above the DPDP floor of 18
  guardianAssuranceLevel: {
    allowed: ['verified_contact', 'identity_check'],
    default: 'verified_contact',
  }, // verified-contact floor, raise-only via the ordered enum
  minorBannedCategoriesExtra: { commaList: true, default: '' }, // add-only to the banned floor
  // 040 SSO/MFA org sign-in policy. Defaults preserve current behaviour (all sign-in unchanged until an
  // admin opts in): SSO not required, MFA not required, no social providers permitted, JIT domain
  // allow-list empty, SSO grace 0 days, MFA enrollment grace 7 days.
  ssoRequired: { allowed: ['true', 'false'], default: 'false' },
  mfaRequired: { allowed: ['true', 'false'], default: 'false' },
  permittedSocial: { commaList: true, default: '' }, // comma list of 'google'|'microsoft' (resolver bounds)
  jitEmailDomains: { commaList: true, default: '' }, // comma list of verified email domains (FR-015)
  ssoGracePeriodDays: { numericMin: 0, default: '0' }, // grace before SSO-required enforced (default 0)
  mfaEnrollmentGraceDays: { numericMin: 0, default: '7' }, // enrollment window before MFA-required blocks
};

export const validatePolicy = (key: string, value: string): void => {
  const spec = POLICY_CATALOG[key];
  if (!spec) throw new PolicyOutOfBoundsError(`Unknown policy "${key}"`);
  if (spec.numericMin !== undefined) {
    const n = Number(value);
    if (!Number.isInteger(n) || n < spec.numericMin) {
      throw new PolicyOutOfBoundsError(`Policy "${key}" must be an integer >= ${spec.numericMin}`);
    }
    return;
  }
  if (spec.commaList) {
    if (value.length > 500) {
      throw new PolicyOutOfBoundsError(`Policy "${key}" list is too long`);
    }
    return; // any comma list is accepted; the floor is enforced in the resolver, not here
  }
  if (spec.allowed && !spec.allowed.includes(value)) {
    throw new PolicyOutOfBoundsError(`Policy "${key}" must be one of: ${spec.allowed.join(', ')}`);
  }
};

export const defaultPolicies = (): Record<string, string> =>
  Object.fromEntries(Object.entries(POLICY_CATALOG).map(([k, s]) => [k, s.default]));
