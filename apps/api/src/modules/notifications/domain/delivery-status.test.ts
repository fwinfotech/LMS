import { describe, expect, it } from 'vitest';

import { canTransition, isDeliveryStatus } from './delivery-status';

describe('033 DeliveryStatus transitions', () => {
  it('allows the legal status machine transitions', () => {
    expect(canTransition('queued', 'sent')).toBe(true);
    expect(canTransition('queued', 'suppressed')).toBe(true);
    expect(canTransition('sent', 'delivered')).toBe(true);
    expect(canTransition('sent', 'failed')).toBe(true);
  });

  it('rejects illegal transitions (terminal states never advance)', () => {
    expect(canTransition('delivered', 'sent')).toBe(false);
    expect(canTransition('suppressed', 'sent')).toBe(false);
    expect(canTransition('failed', 'delivered')).toBe(false);
    expect(canTransition('delivered', 'failed')).toBe(false);
  });

  it('isDeliveryStatus guards the union', () => {
    expect(isDeliveryStatus('queued')).toBe(true);
    expect(isDeliveryStatus('nonsense')).toBe(false);
  });
});
