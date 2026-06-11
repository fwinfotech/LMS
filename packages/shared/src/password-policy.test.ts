/**
 * T014 — password-policy schema tests (FR-002, research R5): 11 chars
 * rejected `too_short`, 129 rejected `too_long`, 12 and 128 accepted,
 * reason codes stable.
 */
import { describe, expect, it } from 'vitest';
import {
  PASSWORD_MAX_LENGTH,
  PASSWORD_MIN_LENGTH,
  checkPasswordPolicy,
  passwordPolicySchema,
} from './password-policy.js';

describe('passwordPolicySchema (FR-002)', () => {
  it('rejects an 11-character password with reason too_short', () => {
    const result = passwordPolicySchema.safeParse('a'.repeat(11));
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toBe('too_short');
    }
    expect(checkPasswordPolicy('a'.repeat(11))).toBe('too_short');
  });

  it('rejects a 129-character password with reason too_long', () => {
    const result = passwordPolicySchema.safeParse('a'.repeat(129));
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.message).toBe('too_long');
    }
    expect(checkPasswordPolicy('a'.repeat(129))).toBe('too_long');
  });

  it('accepts exactly 12 characters', () => {
    expect(passwordPolicySchema.safeParse('a'.repeat(12)).success).toBe(true);
    expect(checkPasswordPolicy('a'.repeat(12))).toBeNull();
  });

  it('accepts exactly 128 characters', () => {
    expect(passwordPolicySchema.safeParse('a'.repeat(128)).success).toBe(true);
    expect(checkPasswordPolicy('a'.repeat(128))).toBeNull();
  });

  it('imposes no composition rules (long all-lowercase passphrase passes)', () => {
    expect(
      passwordPolicySchema.safeParse('correct horse battery staple').success,
    ).toBe(true);
  });

  it('exposes stable boundary constants', () => {
    expect(PASSWORD_MIN_LENGTH).toBe(12);
    expect(PASSWORD_MAX_LENGTH).toBe(128);
  });
});
