import { describe, expect, it } from 'vitest';

import type {
  CourseAccessRequirementPort,
  FallbackGrantCounter,
  FallbackGrantSignalPort,
  ProviderProbe,
} from './ports';

describe('entitlement port contracts (035)', () => {
  it('fakes satisfy the port interfaces and the counter round-trips', () => {
    const access: CourseAccessRequirementPort = {
      accessRequirement: async () => 'paid',
    };
    const probe: ProviderProbe = {
      hasProvider: () => false,
      isAllowed: async () => true,
    };
    const emitted: unknown[] = [];
    const signal: FallbackGrantSignalPort = {
      emitGrant: (input) => {
        emitted.push(input);
      },
    };
    let n = 0;
    const counter: FallbackGrantCounter = {
      increment: () => {
        n += 1;
      },
      count: () => n,
    };

    expect(typeof access.accessRequirement).toBe('function');
    expect(probe.hasProvider()).toBe(false);
    signal.emitGrant({ tenantId: 't', accountId: 'a', courseId: 'c', accessRequirement: 'paid' });
    expect(emitted).toHaveLength(1);

    counter.increment();
    counter.increment();
    expect(counter.count()).toBe(2);
  });
});
