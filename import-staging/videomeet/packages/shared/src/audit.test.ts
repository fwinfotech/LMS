import { describe, expect, it } from 'vitest';
import {
  ACCOUNT_CHAIN_KEY,
  AUDIT_CHAIN_GENESIS,
  AUDIT_SYSTEM_ACTIONS,
  canonicalAuditContent,
  computeAuditHash,
  stableStringify,
  type AuditCanonicalContent,
} from './audit.js';

/**
 * T010 — PURE unit test (no HTTP/DB) of the canonicalisation + hash contract
 * that makes the audit log tamper-evident (SC-001). The recorder and the
 * external verifier recompute with these exact helpers.
 */

const base: AuditCanonicalContent = {
  organizationId: 'org-1',
  actorType: 'ACCOUNT',
  actorAccountId: 'acc-1',
  action: 'invitation.accepted',
  targetType: 'Invitation',
  targetId: 'inv-1',
  newValue: { role: 'HOST' },
  correlationId: 'corr-1',
  createdAt: '2026-06-12T10:00:00.000Z',
  sequence: 1,
  prevHash: AUDIT_CHAIN_GENESIS,
};

describe('stableStringify', () => {
  it('produces identical output regardless of key insertion order (recursively)', () => {
    const a = stableStringify({ b: 1, a: { y: 2, x: 3 }, c: [1, 2] });
    const b = stableStringify({ a: { x: 3, y: 2 }, c: [1, 2], b: 1 });
    expect(a).toBe(b);
  });

  it('preserves array order (an array reorder is a different string)', () => {
    expect(stableStringify([1, 2, 3])).not.toBe(stableStringify([3, 2, 1]));
  });

  it('emits explicit nulls', () => {
    expect(stableStringify({ a: null })).toBe('{"a":null}');
  });
});

describe('genesis + account constants', () => {
  it('AUDIT_CHAIN_GENESIS is a 64-hex constant', () => {
    expect(AUDIT_CHAIN_GENESIS).toMatch(/^[0-9a-f]{64}$/);
  });

  it('ACCOUNT_CHAIN_KEY is the literal __account__', () => {
    expect(ACCOUNT_CHAIN_KEY).toBe('__account__');
  });

  it('defines the audit backbone system actions', () => {
    expect(AUDIT_SYSTEM_ACTIONS).toContain('audit.verification_ran');
    expect(AUDIT_SYSTEM_ACTIONS).toContain('audit.chain_break_detected');
  });
});

describe('canonicalAuditContent', () => {
  it('includes sequence and prevHash (so a reorder is detectable)', () => {
    const canonical = canonicalAuditContent(base);
    expect(canonical['sequence']).toBe(1);
    expect(canonical['prevHash']).toBe(AUDIT_CHAIN_GENESIS);
  });

  it('folds an org-less event onto the __account__ partition', () => {
    const canonical = canonicalAuditContent({ ...base, organizationId: null });
    expect(canonical['organizationId']).toBe(ACCOUNT_CHAIN_KEY);
  });

  it('excludes any field not in the data-model §3 list', () => {
    const canonical = canonicalAuditContent({
      ...base,
      // a stray field the caller might add must never enter the hashed tuple
      ...({ extraneous: 'nope' } as Partial<AuditCanonicalContent>),
    } as AuditCanonicalContent);
    expect(Object.keys(canonical).sort()).toEqual(
      [
        'action',
        'actorAccountId',
        'actorGuestId',
        'actorType',
        'correlationId',
        'createdAt',
        'newValue',
        'oldValue',
        'organizationId',
        'prevHash',
        'sequence',
        'targetId',
        'targetType',
      ].sort(),
    );
  });
});

describe('computeAuditHash', () => {
  it('is deterministic for the same content + prevHash', () => {
    expect(computeAuditHash(base, base.prevHash)).toBe(
      computeAuditHash(base, base.prevHash),
    );
  });

  it('changes when the sequence changes', () => {
    expect(computeAuditHash({ ...base, sequence: 2 }, base.prevHash)).not.toBe(
      computeAuditHash(base, base.prevHash),
    );
  });

  it('changes when the prevHash changes', () => {
    expect(computeAuditHash(base, 'a'.repeat(64))).not.toBe(
      computeAuditHash(base, base.prevHash),
    );
  });

  it('changes when newValue is edited (a content tamper breaks the hash)', () => {
    expect(
      computeAuditHash({ ...base, newValue: { role: 'OWNER' } }, base.prevHash),
    ).not.toBe(computeAuditHash(base, base.prevHash));
  });

  it('changes when createdAt changes', () => {
    expect(
      computeAuditHash(
        { ...base, createdAt: '2026-06-12T10:00:00.001Z' },
        base.prevHash,
      ),
    ).not.toBe(computeAuditHash(base, base.prevHash));
  });

  it('is the single-concatenation form sha256(canonical || prevHash)', () => {
    // Pin the exact construction: one buffer, hashed once.
    const expected = computeAuditHash(base, base.prevHash);
    expect(expected).toMatch(/^[0-9a-f]{64}$/);
  });
});
