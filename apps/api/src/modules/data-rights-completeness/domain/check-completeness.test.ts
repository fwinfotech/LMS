import { describe, expect, it } from 'vitest';

import { checkCompleteness } from './check-completeness';
import type { PersonalDataStore, StoreKey } from './personal-data-stores';

const store = (key: StoreKey): PersonalDataStore => ({ key, owningModule: key, description: key });

const manifest: PersonalDataStore[] = [
  store('enrollments'),
  store('submissions'),
  store('consent_ledger'),
];

describe('checkCompleteness (037, FR-002/014)', () => {
  it('is ok when every manifest store has both a provider and an eraser', () => {
    const keys: StoreKey[] = ['enrollments', 'submissions', 'consent_ledger'];
    const report = checkCompleteness(manifest, keys, keys, []);
    expect(report.ok).toBe(true);
    expect(report.covered).toEqual(['enrollments', 'submissions', 'consent_ledger']);
    expect(report.uncovered).toEqual([]);
    expect(report.orphanExemptions).toEqual([]);
  });

  it('fails (fail-closed) and names a store with no registered provider+eraser', () => {
    const report = checkCompleteness(
      manifest,
      ['enrollments', 'consent_ledger'], // submissions provider missing
      ['enrollments', 'submissions', 'consent_ledger'],
      [],
    );
    expect(report.ok).toBe(false);
    expect(report.uncovered).toContain('submissions');
    expect(report.covered).not.toContain('submissions');
  });

  it('fails when a store has a provider but no eraser (both are required)', () => {
    const report = checkCompleteness(
      manifest,
      ['enrollments', 'submissions', 'consent_ledger'],
      ['enrollments', 'consent_ledger'], // submissions eraser missing
      [],
    );
    expect(report.ok).toBe(false);
    expect(report.uncovered).toEqual(['submissions']);
  });

  it('treats a declared exemption as covered, removing it from uncovered', () => {
    const report = checkCompleteness(
      manifest,
      ['enrollments', 'consent_ledger'],
      ['enrollments', 'consent_ledger'],
      [{ key: 'submissions', reason: 'preserved by design' }],
    );
    expect(report.ok).toBe(true);
    expect(report.exempt).toEqual(['submissions']);
    expect(report.uncovered).toEqual([]);
  });

  it('fails on an orphan exemption with no matching manifest entry', () => {
    const keys: StoreKey[] = ['enrollments', 'submissions', 'consent_ledger'];
    const report = checkCompleteness(manifest, keys, keys, [
      { key: 'billing', reason: 'stale exemption' },
    ]);
    expect(report.ok).toBe(false);
    expect(report.orphanExemptions).toEqual(['billing']);
  });
});
