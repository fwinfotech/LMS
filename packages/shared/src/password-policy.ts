import { z } from 'zod';

/**
 * Platform password policy (FR-002, research R5): minimum 12 characters,
 * maximum 128, screening against a known-compromised-password list, NO
 * composition rules and NO forced rotation.
 *
 * The same schema validates API DTOs and web/admin forms so the two can
 * never drift. Breach screening needs the server-side breach port, so the
 * schema covers length only; `compromised` completes the reason union for
 * typed error handling on both sides.
 */

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;

/** Stable, machine-readable violation reasons (clients branch on these). */
export type PasswordPolicyViolation = 'too_short' | 'too_long' | 'compromised';

export const passwordPolicySchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, { message: 'too_short' })
  .max(PASSWORD_MAX_LENGTH, { message: 'too_long' });

/**
 * Length-rule check with a typed reason. Returns `null` when the password
 * passes the length rules; breach screening (the `compromised` reason) is a
 * separate server-side check behind the PasswordBreachPort.
 */
export function checkPasswordPolicy(
  password: string,
): Exclude<PasswordPolicyViolation, 'compromised'> | null {
  if (password.length < PASSWORD_MIN_LENGTH) return 'too_short';
  if (password.length > PASSWORD_MAX_LENGTH) return 'too_long';
  return null;
}
