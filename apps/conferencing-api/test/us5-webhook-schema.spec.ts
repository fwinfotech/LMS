/**
 * T041 (US5, SC-006/FR-019): the webhookEventSchema accepts a well-formed event and
 * rejects a malformed / extra-field payload (the boundary validation that runs before
 * billing logic).
 */
import { webhookEventSchema } from '@repo/conferencing-domain';
import { describe, expect, it } from 'vitest';

describe('webhookEventSchema (T041)', () => {
  it('accepts a well-formed normalized event', () => {
    const ok = webhookEventSchema.safeParse({
      id: 'evt_1',
      type: 'PAYMENT_SUCCEEDED',
      created_at: 1750000000,
      payload: { subscription: { id: 'mock_sub_1' }, amount: 589410 },
    });
    expect(ok.success).toBe(true);
  });

  it('rejects a malformed payload (missing id)', () => {
    const bad = webhookEventSchema.safeParse({
      type: 'PAYMENT_SUCCEEDED',
      created_at: 1750000000,
      payload: {},
    });
    expect(bad.success).toBe(false);
  });

  it('rejects an unknown event type', () => {
    const bad = webhookEventSchema.safeParse({
      id: 'evt_1',
      type: 'SOMETHING_ELSE',
      created_at: 1750000000,
      payload: {},
    });
    expect(bad.success).toBe(false);
  });

  it('rejects extra top-level fields (.strict)', () => {
    const bad = webhookEventSchema.safeParse({
      id: 'evt_1',
      type: 'PAYMENT_SUCCEEDED',
      created_at: 1750000000,
      payload: {},
      injected: 'extra',
    });
    expect(bad.success).toBe(false);
  });
});
