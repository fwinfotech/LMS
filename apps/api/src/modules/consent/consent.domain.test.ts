import type { ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import { ConsentRequiredError } from '@repo/shared-kernel';
import { describe, expect, it } from 'vitest';

import type { ConsentService } from './application/consent.service';
import { deriveStatus } from './domain/consent-state';
import { sanitizeEvidence } from './domain/evidence';
import { DEFAULT_PURPOSES, isLegalBasis } from './domain/purpose';
import { ConsentGateGuard } from './presentation/consent-gate.guard';

const now = new Date('2026-06-01T00:00:00Z');
const day = 24 * 60 * 60 * 1000;

describe('deriveStatus (FR-004/014)', () => {
  it('is not granted with no entry or a withdrawal', () => {
    expect(deriveStatus('marketing', null, 365, now).granted).toBe(false);
    expect(
      deriveStatus(
        'marketing',
        { granted: false, basis: 'consent', wordingVersion: 'v1', createdAt: now },
        365,
        now,
      ).granted,
    ).toBe(false);
  });

  it('is granted for a recent grant; expires after the validity window', () => {
    const grantedAt = new Date(now.getTime() - 10 * day);
    const entry = { granted: true, basis: 'consent', wordingVersion: 'v1', createdAt: grantedAt };
    expect(deriveStatus('marketing', entry, 365, now).granted).toBe(true);
    const expired = deriveStatus('marketing', entry, 5, now);
    expect(expired.granted).toBe(false);
    expect(expired.expired).toBe(true);
  });

  it('never expires when validity is null', () => {
    const entry = {
      granted: true,
      basis: 'contract',
      wordingVersion: 'v1',
      createdAt: new Date(now.getTime() - 9999 * day),
    };
    const s = deriveStatus('account_essentials', entry, null, now);
    expect(s.granted).toBe(true);
    expect(s.expiresAt).toBeNull();
  });
});

describe('purpose catalogue', () => {
  it('gates marketing/analytics/third-party but not account essentials', () => {
    const gated = new Set(DEFAULT_PURPOSES.filter((p) => p.gated).map((p) => p.key));
    expect(gated.has('marketing')).toBe(true);
    expect(gated.has('analytics')).toBe(true);
    expect(gated.has('third_party_sharing')).toBe(true);
    expect(gated.has('account_essentials')).toBe(false);
  });
  it('validates legal bases', () => {
    expect(isLegalBasis('consent')).toBe(true);
    expect(isLegalBasis('vibes')).toBe(false);
  });
});

describe('sanitizeEvidence (FR-008/011)', () => {
  it('one-way hashes PII keys and keeps non-PII proof', () => {
    const out = sanitizeEvidence({
      ip: '1.2.3.4',
      userAgent: 'curl/8',
      email: 'a@b.io',
      formId: 'consent-v1',
    });
    expect(out.ip).toBeUndefined();
    expect(out.ipHash).toMatch(/^[0-9a-f]{32}$/);
    expect(out.userAgent).toBeUndefined();
    expect(out.userAgentHash).toBeDefined();
    expect(out.email).toBeUndefined();
    expect(out.emailHash).toBeDefined();
    expect(out.formId).toBe('consent-v1');
  });

  it('caps key count and value length', () => {
    const big: Record<string, unknown> = {};
    for (let i = 0; i < 50; i++) big[`k${i}`] = i;
    expect(Object.keys(sanitizeEvidence(big)).length).toBeLessThanOrEqual(20);
    const long = sanitizeEvidence({ note: 'x'.repeat(2000) });
    expect((long.note as string).length).toBeLessThanOrEqual(512);
  });
});

describe('ConsentGateGuard (FR-005/006)', () => {
  const ctxFor = (principal: unknown): ExecutionContext =>
    ({
      getHandler: () => undefined,
      getClass: () => undefined,
      switchToHttp: () => ({ getRequest: () => ({ principal }) }),
    }) as unknown as ExecutionContext;

  const guardWith = (purpose: string | undefined, granted: boolean): ConsentGateGuard => {
    const reflector = { getAllAndOverride: () => purpose } as unknown as Reflector;
    const consent = { isGranted: async () => granted } as unknown as ConsentService;
    return new ConsentGateGuard(reflector, consent);
  };

  it('allows routes without a consent requirement', async () => {
    await expect(guardWith(undefined, false).canActivate(ctxFor(undefined))).resolves.toBe(true);
  });

  it('allows when consent is present', async () => {
    const principal = { accountId: 'a', tenantId: 't', role: 'learner' };
    await expect(guardWith('marketing', true).canActivate(ctxFor(principal))).resolves.toBe(true);
  });

  it('denies (403 consent_required) when consent is absent', async () => {
    const principal = { accountId: 'a', tenantId: 't', role: 'learner' };
    await expect(
      guardWith('marketing', false).canActivate(ctxFor(principal)),
    ).rejects.toBeInstanceOf(ConsentRequiredError);
  });

  it('denies when there is no authenticated principal', async () => {
    await expect(
      guardWith('marketing', true).canActivate(ctxFor(undefined)),
    ).rejects.toBeInstanceOf(ConsentRequiredError);
  });
});
