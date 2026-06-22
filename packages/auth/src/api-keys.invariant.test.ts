import { type Action, MIN_ROLE, type Role, ROLE_ORDER } from '@repo/permissions';
import { ValidationFailedError } from '@repo/novaflow-shared-kernel';
import { describe, expect, it } from 'vitest';

import { hashKey, keyCan, mintApiKey, parseApiKey, validateScopes, verifyKey } from './api-keys';

const ALL_ACTIONS = Object.keys(MIN_ROLE) as Action[];

/**
 * INV-NO-ESCALATION (SC-002): an API key's effective ability is exactly `role ∩ scopes`. A scope
 * outside the role's reach is dropped (the role gate still denies it); an action outside the scope
 * set is denied even when the role would allow it. No combination escalates beyond the role.
 */
describe('INVARIANT INV-NO-ESCALATION: api-key ability = role ∩ scopes', () => {
  it('an action outside the scope set is denied even when the role allows it', () => {
    // org_owner can do everything by role, but a read-only key is still read-only.
    const scopes: Action[] = ['node:read'];
    expect(keyCan('org_owner', scopes, 'node:read')).toBe(true);
    expect(keyCan('org_owner', scopes, 'node:create')).toBe(false);
    expect(keyCan('org_owner', scopes, 'member:manage')).toBe(false);
  });

  it('a scope above the attached role is dropped (role gate wins)', () => {
    // A member-role key scoped to member:manage cannot manage members — role lacks the ability.
    const scopes: Action[] = ['member:manage', 'node:read'];
    expect(keyCan('member', scopes, 'member:manage')).toBe(false);
    expect(keyCan('member', scopes, 'node:read')).toBe(true);
  });

  it('for EVERY (role, scope-set, action), keyCan ⇒ role can AND action in scopes', () => {
    for (const role of ROLE_ORDER as readonly Role[]) {
      // Grant the key ALL scopes — the strongest possible scope set.
      for (const action of ALL_ACTIONS) {
        const allowed = keyCan(role, ALL_ACTIONS, action);
        // With all scopes, the key can do exactly what the role can — never more.
        const roleCan = ROLE_ORDER.indexOf(role) >= ROLE_ORDER.indexOf(MIN_ROLE[action]);
        expect(allowed).toBe(roleCan);
        // Removing the scope must deny the action regardless of role.
        expect(keyCan(role, [], action)).toBe(false);
      }
    }
  });

  it('validateScopes rejects unknown scopes with a typed error (never a 500)', () => {
    expect(() => validateScopes(['node:read'])).not.toThrow();
    expect(() => validateScopes([])).toThrow(ValidationFailedError);
    expect(() => validateScopes(['not:a:scope'])).toThrow(ValidationFailedError);
    expect(() => validateScopes(['node:read', 'node:read'])).not.toThrow();
    expect(validateScopes(['node:read', 'node:read'])).toEqual(['node:read']);
  });

  it('mint → verify round-trips; only the digest is exposed for storage', () => {
    const k = mintApiKey();
    const parsed = parseApiKey(k.plaintext);
    expect(parsed).not.toBeNull();
    expect(parsed!.prefix).toBe(k.prefix);
    expect(verifyKey(parsed!.secret, k.digest)).toBe(true);
    expect(verifyKey('wrong', k.digest)).toBe(false);
    expect(k.digest).not.toContain(parsed!.secret);
    expect(k.digest).toBe(hashKey(parsed!.secret));
  });

  it('parseApiKey rejects malformed keys (no 500 path on a bad credential)', () => {
    expect(parseApiKey('garbage')).toBeNull();
    expect(parseApiKey('nfk_abc.')).toBeNull();
    expect(parseApiKey('.secret')).toBeNull();
    expect(parseApiKey('wrongprefix.secret')).toBeNull();
  });
});
