import type { EffectivePermission } from '@repo/novaflow-api-client';
import { describe, expect, it } from 'vitest';

import { nodeAccessView } from './node-access';

const eff = (level: EffectivePermission['level']): EffectivePermission => ({ level, explanation: [] });

describe('nodeAccessView (mobile, 056)', () => {
  it('exposes the recorded creator and derives affordance flags from the server level', () => {
    const v = nodeAccessView({ createdBy: 'acct-1' }, eff('write'));
    expect(v.creator).toBe('acct-1');
    expect(v.hasCreator).toBe(true);
    expect(v.level).toBe('write');
    expect(v.canComment).toBe(true);
    expect(v.canWrite).toBe(true);
    expect(v.canAdmin).toBe(false);
  });

  it('marks a creatorless node as workspace-administered', () => {
    const v = nodeAccessView({ createdBy: null }, eff('read'));
    expect(v.hasCreator).toBe(false);
    expect(v.creator).toBeNull();
    expect(v.canWrite).toBe(false);
  });

  it('a none level confers no affordances', () => {
    const v = nodeAccessView({ createdBy: 'x' }, eff('none'));
    expect(v.level).toBe('none');
    expect(v.canComment).toBe(false);
    expect(v.canWrite).toBe(false);
    expect(v.canAdmin).toBe(false);
  });
});
