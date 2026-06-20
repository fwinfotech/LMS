import { describe, expect, it } from 'vitest';

import type { DmContactabilityPort } from '../domain/ports';
import type { DmScope } from '../domain/value-objects';
import { DmContactabilityPolicy } from './dm-contactability.policy';

/** A fake port: share_course permits only a fixed co-enrolled pair; org permits any same-tenant pair. */
const port: DmContactabilityPort = {
  canMessage: async (_tenantId, actorId, targetId, scope: DmScope) => {
    if (scope === 'org') return true; // any same-tenant pair
    const sharedPair = new Set(['A:B']);
    return sharedPair.has([actorId, targetId].sort().join(':'));
  },
};

describe('049 DmContactabilityPolicy (INV-6 fail-closed)', () => {
  const policy = new DmContactabilityPolicy(port);

  it('share_course permits a co-enrolled pair and refuses a stranger', async () => {
    expect(await policy.canMessage('t', 'A', 'B', 'share_course')).toBe(true);
    expect(await policy.canMessage('t', 'A', 'STRANGER', 'share_course')).toBe(false);
  });

  it('org scope permits any same-tenant pair', async () => {
    expect(await policy.canMessage('t', 'A', 'STRANGER', 'org')).toBe(true);
  });

  it('never permits self-messaging regardless of scope', async () => {
    expect(await policy.canMessage('t', 'A', 'A', 'org')).toBe(false);
    expect(await policy.canMessage('t', 'A', 'A', 'share_course')).toBe(false);
  });
});
