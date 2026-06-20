import { describe, expect, it } from 'vitest';

import { formatInvoiceNumber } from './format-invoice-number';

const DEFAULT = '{PREFIX}/{FY}/{NNNNNN}';

describe('formatInvoiceNumber (038, FR-009)', () => {
  it('renders the default template with a 6-digit zero-padded sequence', () => {
    expect(formatInvoiceNumber(DEFAULT, { prefix: 'INV', fy: '2026-27', seq: 123 })).toBe(
      'INV/2026-27/000123',
    );
  });

  it('credit-note prefix renders its own series', () => {
    expect(formatInvoiceNumber(DEFAULT, { prefix: 'CRN', fy: '2026-27', seq: 7 })).toBe(
      'CRN/2026-27/000007',
    );
  });

  it('does not truncate a sequence wider than the pad width', () => {
    expect(formatInvoiceNumber(DEFAULT, { prefix: 'INV', fy: '2026-27', seq: 1234567 })).toBe(
      'INV/2026-27/1234567',
    );
  });

  it('respects a per-org override template and width', () => {
    expect(
      formatInvoiceNumber('{PREFIX}-{FY}-{NNNN}', { prefix: 'BOS', fy: '2026-27', seq: 5 }),
    ).toBe('BOS-2026-27-0005');
  });
});
