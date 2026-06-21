import { describe, expect, it } from 'vitest';

import {
  assertScopeWithinBounds,
  hashSecret,
  mintSecret,
  parsePresentedSecret,
  ScopeBoundsError,
  verifySecret,
} from './credential-secret.js';

/**
 * T016 — PURE unit tests (no HTTP/DB) for the scope-bounds predicate + the
 * secret-format/hash helpers (feature 019, SC-002/SC-003/SC-004). The canonical
 * place SC-003's no-escalation + SC-004's hash-only rules are pinned.
 */

describe('credential secret helpers (SC-002/SC-004)', () => {
  it('mintSecret returns a vmk_<keyId>.<plaintext> presented form', () => {
    const { keyId, plaintext, presented } = mintSecret();
    expect(keyId.startsWith('vmk_')).toBe(true);
    expect(plaintext.length).toBeGreaterThan(20);
    expect(presented).toBe(`${keyId}.${plaintext}`);
    const parsed = parsePresentedSecret(presented);
    expect(parsed).toEqual({ keyId, plaintext });
  });

  it('parsePresentedSecret rejects a malformed / non-vmk credential', () => {
    expect(parsePresentedSecret('no-dot')).toBeNull();
    expect(parsePresentedSecret('abc.def')).toBeNull(); // not vmk_
    expect(parsePresentedSecret('vmk_x.')).toBeNull(); // empty plaintext
    expect(parsePresentedSecret('.plaintext')).toBeNull();
  });

  it('hashSecret is argon2id (verify-only) and is NOT the plaintext', () => {
    const { plaintext } = mintSecret();
    const hash = hashSecret(plaintext);
    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(hash.includes(plaintext)).toBe(false);
  });

  it('verifySecret is true for the right secret, false otherwise (SC-004 hash-only)', () => {
    const { plaintext } = mintSecret();
    const hash = hashSecret(plaintext);
    expect(verifySecret(plaintext, hash)).toBe(true);
    expect(verifySecret(`${plaintext}x`, hash)).toBe(false);
    expect(verifySecret('totally-wrong', hash)).toBe(false);
  });

  it('two mints produce distinct keyIds + secrets (no reuse)', () => {
    const a = mintSecret();
    const b = mintSecret();
    expect(a.keyId).not.toBe(b.keyId);
    expect(a.plaintext).not.toBe(b.plaintext);
  });
});

describe('assertScopeWithinBounds (SC-003 no escalation)', () => {
  it('passes a mapped role + subset within the mapped role AND ≤ the issuer', () => {
    expect(() =>
      assertScopeWithinBounds('HOST', ['meeting:create', 'meeting:read'], 'OWNER'),
    ).not.toThrow();
    // No subset (full mapped-role perms), issuer ≥ mapped.
    expect(() => assertScopeWithinBounds('HOST', [], 'ADMIN')).not.toThrow();
  });

  it('throws VALIDATION_FAILED for a subset member not in the mapped role', () => {
    try {
      assertScopeWithinBounds('HOST', ['billing:manage'], 'OWNER');
      expect.unreachable('expected a ScopeBoundsError');
    } catch (error) {
      expect(error).toBeInstanceOf(ScopeBoundsError);
      expect((error as ScopeBoundsError).code).toBe('VALIDATION_FAILED');
    }
  });

  it('throws INTEGRATION_SCOPE_EXCEEDS_ISSUER when the mapped role out-ranks the issuer', () => {
    // An ADMIN issuing an OWNER-mapped credential — OWNER holds billing:manage which
    // ADMIN does not, so OWNER out-ranks ADMIN.
    try {
      assertScopeWithinBounds('OWNER', [], 'ADMIN');
      expect.unreachable('expected a ScopeBoundsError');
    } catch (error) {
      expect(error).toBeInstanceOf(ScopeBoundsError);
      expect((error as ScopeBoundsError).code).toBe('INTEGRATION_SCOPE_EXCEEDS_ISSUER');
    }
  });

  it('an AUDITOR-mapped credential holds only read perms (no mutating perm reachable)', () => {
    // AUDITOR's full set is within OWNER, so issuing it passes; the matrix guarantees
    // it carries no mutating permission (proven structurally in the shared matrix test).
    expect(() => assertScopeWithinBounds('AUDITOR', [], 'OWNER')).not.toThrow();
  });
});
