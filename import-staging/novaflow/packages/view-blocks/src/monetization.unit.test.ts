import { describe, expect, it } from 'vitest';

import { buildBillingView } from './billing';
import { buildConnectorRows } from './connectors';
import { buildEntitlementsView, buildUsageView } from './entitlements';
import { buildWebhookDeliveryRows, buildWebhookEndpointRows } from './webhooks';

describe('060 monetization read-models', () => {
  it('buildBillingView derives renewal/seats/paid flags', () => {
    const v = buildBillingView({ planTier: 'pro', status: 'active', currentPeriodEnd: '2026-07-01', seatsPurchased: 10, seatsInUse: 10 });
    expect(v.isPaid).toBe(true);
    expect(v.seatsAvailable).toBe(0);
    expect(v.seatsExhausted).toBe(true);
    expect(v.renewal).toBe('2026-07-01');

    const free = buildBillingView({ planTier: 'free', status: 'free', currentPeriodEnd: null, seatsPurchased: 3, seatsInUse: 1 });
    expect(free.isPaid).toBe(false);
    expect(free.renewal).toBeNull();
    expect(free.seatsAvailable).toBe(2);
  });

  it('buildEntitlementsView computes percent + at-limit', () => {
    const v = buildEntitlementsView({ tier: 'pro', flags: { webhooks: true }, limits: { max_webhook_endpoints: { limit: 5, current: 5 } } });
    expect(v.flags).toEqual([{ key: 'webhooks', granted: true }]);
    expect(v.limits[0]).toMatchObject({ key: 'max_webhook_endpoints', percent: 100, atLimit: true });
  });

  it('buildUsageView sorts by metric', () => {
    const v = buildUsageView([{ metric: 'b', period: 'p', total: 1 }, { metric: 'a', period: 'p', total: 2 }]);
    expect(v.map((t) => t.metric)).toEqual(['a', 'b']);
  });

  it('buildWebhookEndpointRows + deliveries flag state', () => {
    const rows = buildWebhookEndpointRows([{ id: '1', url: 'u', events: ['e'], status: 'quarantined', consecutiveFailures: 5 }]);
    expect(rows[0]!.quarantined).toBe(true);
    const dels = buildWebhookDeliveryRows([{ id: 'd', attempt: 1, status: 'delivered', response_code: 200, next_retry: null, created: 't' }]);
    expect(dels[0]!.succeeded).toBe(true);
  });

  it('buildConnectorRows flags health', () => {
    const rows = buildConnectorRows([{ id: 'c', provider: 'github', status: 'error', lastSync: null, itemCount: 0, declaredEgress: ['api.github.com'] }]);
    expect(rows[0]!.errored).toBe(true);
    expect(rows[0]!.healthy).toBe(false);
  });
});
