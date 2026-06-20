import { describe, expect, it } from 'vitest';

import { subjectPseudonym } from './erased-subject-reference';
import { PERSONAL_DATA_STORES, type StoreKey } from './personal-data-stores';

describe('subjectPseudonym (037, FR-009)', () => {
  it('is stable per (tenant, subject)', () => {
    const a = subjectPseudonym('t1', 's1');
    const b = subjectPseudonym('t1', 's1');
    expect(a).toBe(b);
    expect(a).toMatch(/^erased-subject-[0-9a-f]{12}$/);
  });

  it('differs by subject and by tenant (no collision across scope)', () => {
    expect(subjectPseudonym('t1', 's1')).not.toBe(subjectPseudonym('t1', 's2'));
    expect(subjectPseudonym('t1', 's1')).not.toBe(subjectPseudonym('t2', 's1'));
  });

  it('is non-reversible — the original subject id never appears in the label', () => {
    const subjectId = '11111111-2222-3333-4444-555555555555';
    const pseudonym = subjectPseudonym('tenant-abc', subjectId);
    expect(pseudonym).not.toContain(subjectId);
    expect(pseudonym).not.toContain('tenant-abc');
  });
});

describe('PERSONAL_DATA_STORES manifest (037)', () => {
  it('declares all seventeen personal-data stores with unique keys', () => {
    const keys = PERSONAL_DATA_STORES.map((s) => s.key);
    const expected: StoreKey[] = [
      'enrollments',
      'submissions',
      'grading',
      'certificates',
      'discussions',
      'progress',
      'gamification',
      'billing',
      'calendar',
      'consent_ledger',
      'user_profile',
      'invitation',
      'notifications',
      'reviews',
      'integrity',
      'live_classes',
      'content_standards',
    ];
    expect([...keys].sort()).toEqual([...expected].sort());
    expect(new Set(keys).size).toBe(keys.length);
  });
});
