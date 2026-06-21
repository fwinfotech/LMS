/**
 * T021 — compromised-password screening port (FR-002, research R5).
 * Default adapter: bundled offline SHA-1 top-list (deterministic for tests).
 * An HIBP k-anonymity range-API adapter can be added behind this port later
 * (env-gated) without touching callers.
 */
export interface PasswordBreachPort {
  /** True when the candidate password appears on the known-breached list. */
  isBreached(password: string): Promise<boolean>;
}

export const PASSWORD_BREACH_PORT = Symbol('PASSWORD_BREACH_PORT');
