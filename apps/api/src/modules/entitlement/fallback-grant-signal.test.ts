import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  InProcessFallbackGrantCounter,
  PinoFallbackGrantSignal,
} from './infrastructure/pino-fallback-grant-signal';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('PinoFallbackGrantSignal (035, SC-003)', () => {
  it('emits exactly one warn log with event=entitlement.fallback_grant and no PII, counter +1', () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const counter = new InProcessFallbackGrantCounter();
    const signal = new PinoFallbackGrantSignal(counter);

    signal.emitGrant({
      tenantId: 't-1',
      accountId: 'a-1',
      courseId: 'c-1',
      accessRequirement: 'paid',
    });

    expect(warn).toHaveBeenCalledTimes(1);
    const payload = warn.mock.calls[0]?.[0] as Record<string, unknown>;
    expect(payload.event).toBe('entitlement.fallback_grant');
    expect(payload.accessRequirement).toBe('paid');
    expect(payload).toMatchObject({ tenantId: 't-1', accountId: 'a-1', courseId: 'c-1' });
    // No PII: ids + classification only — no names, emails, tokens, secrets.
    expect(Object.keys(payload).sort()).toEqual(
      ['accessRequirement', 'accountId', 'courseId', 'event', 'tenantId'].sort(),
    );

    expect(counter.count()).toBe(1);
  });

  it('counts each grant exactly once across multiple emits', () => {
    vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const counter = new InProcessFallbackGrantCounter();
    const signal = new PinoFallbackGrantSignal(counter);

    signal.emitGrant({ tenantId: 't', accountId: 'a', courseId: 'c1', accessRequirement: 'paid' });
    signal.emitGrant({ tenantId: 't', accountId: 'a', courseId: 'c2', accessRequirement: 'paid' });
    expect(counter.count()).toBe(2);
  });
});
