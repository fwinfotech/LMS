import { PolicyOutOfBoundsError } from '../domain/errors';

export interface PolicySpec {
  readonly allowed: readonly string[];
  readonly default: string;
}

/** Platform-defined catalog of organization-configurable policies (clarify answer for FR-007). */
export const POLICY_CATALOG: Record<string, PolicySpec> = {
  selfSignupAllowed: { allowed: ['true', 'false'], default: 'false' },
  defaultMemberRole: { allowed: ['learner', 'instructor'], default: 'learner' },
  brandingOverrideAllowed: { allowed: ['true', 'false'], default: 'true' },
};

export const validatePolicy = (key: string, value: string): void => {
  const spec = POLICY_CATALOG[key];
  if (!spec) throw new PolicyOutOfBoundsError(`Unknown policy "${key}"`);
  if (!spec.allowed.includes(value)) {
    throw new PolicyOutOfBoundsError(`Policy "${key}" must be one of: ${spec.allowed.join(', ')}`);
  }
};

export const defaultPolicies = (): Record<string, string> =>
  Object.fromEntries(Object.entries(POLICY_CATALOG).map(([k, s]) => [k, s.default]));
