import { describe, expect, it } from 'vitest';

import {
  ALL_CATEGORIES,
  isKnownCategory,
  isOptionalCategory,
  isRequiredCategory,
  OPTIONAL_CATEGORIES,
  REQUIRED_CATEGORIES,
} from './notification-category';

describe('033 NotificationCategory', () => {
  it('classifies the four required service categories as required (non-mutable)', () => {
    for (const c of REQUIRED_CATEGORIES) {
      expect(isRequiredCategory(c)).toBe(true);
      expect(isOptionalCategory(c)).toBe(false);
    }
    expect([...REQUIRED_CATEGORIES].sort()).toEqual(
      ['announcements', 'certificates_grades', 'enrollment_deadlines', 'security_account'].sort(),
    );
  });

  it('classifies the engagement categories as optional (mutable)', () => {
    for (const c of OPTIONAL_CATEGORIES) {
      expect(isOptionalCategory(c)).toBe(true);
      expect(isRequiredCategory(c)).toBe(false);
    }
    expect([...OPTIONAL_CATEGORIES].sort()).toEqual(['badges', 'promotional', 'social'].sort());
  });

  it('isKnownCategory rejects an unknown category and accepts every declared one', () => {
    for (const c of ALL_CATEGORIES) expect(isKnownCategory(c)).toBe(true);
    expect(isKnownCategory('not_a_category')).toBe(false);
    expect(isRequiredCategory('badges')).toBe(false);
  });
});
