import { describe, expect, it } from 'vitest';

import { indianFinancialYear } from './financial-year';

describe('indianFinancialYear (038, FR-009)', () => {
  it('INV-5: 1 April starts a new financial year', () => {
    expect(indianFinancialYear(new Date('2026-04-01T00:00:00.000Z'))).toBe('2026-27');
  });

  it('INV-5: 31 March is the last day of the previous financial year', () => {
    expect(indianFinancialYear(new Date('2027-03-31T23:59:59.000Z'))).toBe('2026-27');
  });

  it('a mid-year date (June) maps to the April-started FY', () => {
    expect(indianFinancialYear(new Date('2026-06-20T10:00:00.000Z'))).toBe('2026-27');
  });

  it('January maps to the prior calendar-year FY', () => {
    expect(indianFinancialYear(new Date('2027-01-15T00:00:00.000Z'))).toBe('2026-27');
  });

  it('pads the two-digit end year across a decade boundary', () => {
    expect(indianFinancialYear(new Date('2029-04-01T00:00:00.000Z'))).toBe('2029-30');
    expect(indianFinancialYear(new Date('2009-04-01T00:00:00.000Z'))).toBe('2009-10');
  });
});
