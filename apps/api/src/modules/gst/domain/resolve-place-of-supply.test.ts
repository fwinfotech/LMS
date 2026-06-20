import { describe, expect, it } from 'vitest';

import { gstinStateCode, resolvePlaceOfSupply, supplyTypeFor } from './resolve-place-of-supply';

describe('resolvePlaceOfSupply (038, FR-003)', () => {
  it('priority 1: buyer GSTIN state code wins over captured and org state', () => {
    const r = resolvePlaceOfSupply('29ABCDE1234F1Z5', '27', '19');
    expect(r).toEqual({ resolved: true, stateCode: '29' });
  });

  it('priority 2: captured billing state when no GSTIN', () => {
    const r = resolvePlaceOfSupply(null, '27', '19');
    expect(r).toEqual({ resolved: true, stateCode: '27' });
  });

  it('priority 3: buyer org state when no GSTIN and no captured state', () => {
    const r = resolvePlaceOfSupply(null, null, '19');
    expect(r).toEqual({ resolved: true, stateCode: '19' });
  });

  it('INV-3 FAIL-CLOSED: indeterminate when all sources are absent', () => {
    expect(resolvePlaceOfSupply(null, null, null)).toEqual({ resolved: false });
    expect(resolvePlaceOfSupply(undefined, undefined, undefined)).toEqual({ resolved: false });
  });

  it('fail-closed when sources are malformed (not a 2-digit state code)', () => {
    expect(resolvePlaceOfSupply('X', 'ZZ', '1')).toEqual({ resolved: false });
  });

  it('gstinStateCode reads the first two characters', () => {
    expect(gstinStateCode('27ABCDE1234F1Z5')).toBe('27');
  });
});

describe('supplyTypeFor (038, FR-002)', () => {
  it('intra-state when seller state equals place-of-supply', () => {
    expect(supplyTypeFor('27', '27')).toBe('intra_state');
  });
  it('inter-state when they differ', () => {
    expect(supplyTypeFor('27', '29')).toBe('inter_state');
  });
});
