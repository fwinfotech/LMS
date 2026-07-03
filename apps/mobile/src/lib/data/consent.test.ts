import { describe, expect, it } from 'vitest';

import { mapConsents } from './consent';

describe('mapConsents', () => {
  it('maps the {status} catalogue with grant flags', () => {
    const consents = mapConsents({
      data: {
        status: [{ purpose: 'analytics', name: 'Analytics', granted: true, since: '2026-01-01' }],
      },
    });
    expect(consents).toEqual([
      { purpose: 'analytics', name: 'Analytics', granted: true, since: '2026-01-01' },
    ]);
  });

  it('drops entries without a purpose and defaults granted=false', () => {
    const consents = mapConsents({
      data: { status: [{ name: 'no purpose' }, { purpose: 'p2', name: 'P2' }] },
    });
    expect(consents).toHaveLength(1);
    expect(consents[0]).toMatchObject({ purpose: 'p2', granted: false, since: null });
  });
});
