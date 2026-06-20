import { ValidationFailedError } from '@repo/shared-kernel';
import { describe, expect, it } from 'vitest';

import { AGE_THRESHOLD_FLOOR, AgeThreshold } from './domain/age-threshold';
import { ASSURANCE_FLOOR, meetsFloor } from './domain/assurance';
import {
  BANNED_CATEGORY_FLOOR,
  isBannedForMinor,
  parseExtraCategories,
} from './domain/banned-category';
import { ageYears, isMinor } from './domain/minor-status';

const now = new Date('2026-06-20T00:00:00.000Z');

describe('AgeThreshold (floor 18, raise-only)', () => {
  it('defaults to 18 when no policy value', () => {
    expect(AgeThreshold.fromPolicy(null).years).toBe(18);
    expect(AgeThreshold.fromPolicy('').years).toBe(18);
    expect(AgeThreshold.DEFAULT.years).toBe(AGE_THRESHOLD_FLOOR);
  });

  it('accepts a raise above the floor', () => {
    expect(AgeThreshold.fromPolicy('21').years).toBe(21);
    expect(AgeThreshold.fromPolicy(19).years).toBe(19);
  });

  it('rejects any value below the DPDP floor of 18', () => {
    expect(() => AgeThreshold.fromPolicy('17')).toThrow(ValidationFailedError);
    expect(() => AgeThreshold.fromPolicy('0')).toThrow(ValidationFailedError);
    expect(() => AgeThreshold.fromPolicy('18.5')).toThrow(ValidationFailedError);
  });
});

describe('ageYears', () => {
  it('counts only completed years across the birthday boundary', () => {
    // born 2008-06-20 → turns 18 exactly on 2026-06-20
    expect(ageYears(new Date('2008-06-20'), now)).toBe(18);
    // day before the 18th birthday → still 17
    expect(ageYears(new Date('2008-06-21'), now)).toBe(17);
    // day after → 18
    expect(ageYears(new Date('2008-06-19'), now)).toBe(18);
  });
});

describe('isMinor (derived on read)', () => {
  const t18 = AgeThreshold.fromPolicy('18');

  it('is a minor strictly below the threshold', () => {
    expect(isMinor(new Date('2012-04-15'), t18, now)).toBe(true); // 14 yrs
  });

  it('is NOT a minor exactly at the threshold (boundary — turns 18 today)', () => {
    expect(isMinor(new Date('2008-06-20'), t18, now)).toBe(false);
  });

  it('is a minor the day before the 18th birthday', () => {
    expect(isMinor(new Date('2008-06-21'), t18, now)).toBe(true);
  });

  it('treats unknown DOB as not-a-minor for adults-only gating (fail-closed handled by resolver)', () => {
    expect(isMinor(null, t18, now)).toBe(false);
    expect(isMinor(undefined, t18, now)).toBe(false);
  });

  it('honors a raised threshold', () => {
    const t21 = AgeThreshold.fromPolicy('21');
    expect(isMinor(new Date('2007-01-01'), t21, now)).toBe(true); // 19, minor under 21
    expect(isMinor(new Date('2007-01-01'), t18, now)).toBe(false); // 19, adult under 18
  });
});

describe('AssuranceLevel ordering / floor', () => {
  it('honors the verified_contact floor and stronger', () => {
    expect(meetsFloor('verified_contact')).toBe(true);
    expect(meetsFloor('identity_check')).toBe(true);
    expect(meetsFloor('identity_check', 'identity_check')).toBe(true);
  });

  it('rejects below-floor or unknown assurance', () => {
    expect(meetsFloor('verified_contact', 'identity_check')).toBe(false);
    expect(meetsFloor('none')).toBe(false);
    expect(meetsFloor(null)).toBe(false);
    expect(meetsFloor(undefined)).toBe(false);
    expect(ASSURANCE_FLOOR).toBe('verified_contact');
  });
});

describe('BannedCategory mapping (floor + tenant extra, never reduced)', () => {
  it('bans the floor categories directly', () => {
    for (const c of BANNED_CATEGORY_FLOOR) expect(isBannedForMinor(c)).toBe(true);
  });

  it('bans purposes that map to a floor category (analytics, marketing)', () => {
    expect(isBannedForMinor('analytics')).toBe(true);
    expect(isBannedForMinor('marketing')).toBe(true);
  });

  it('does not ban guardian-gateable purposes', () => {
    expect(isBannedForMinor('contact_details')).toBe(false);
    expect(isBannedForMinor('third_party_sharing')).toBe(false);
  });

  it('adds tenant extras but the floor is always present', () => {
    const extra = parseExtraCategories('third_party_sharing, special_marketing');
    expect(isBannedForMinor('third_party_sharing', extra)).toBe(true);
    expect(isBannedForMinor('special_marketing', extra)).toBe(true);
    // floor is never reduced even when extras are empty
    expect(isBannedForMinor('profiling', [])).toBe(true);
  });
});
