import { randomUUID } from 'node:crypto';

import { ValidationFailedError } from '@repo/shared-kernel';
import { describe, expect, it, vi } from 'vitest';

import type { Principal } from '../../auth/application/policy.service';
import type { CancellationService } from '../cancellation/application/cancellation.service';
import type { BillingConfigService } from '../config/application/billing-config.service';
import type { RefundService } from '../refund/application/refund.service';
import { BillingLifecycleController } from './billing-lifecycle.controller';

const user: Principal = { accountId: randomUUID(), tenantId: randomUUID(), role: 'org_admin' };

const build = () => {
  const refunds = { refund: vi.fn(async () => ({ refundId: 'r1' })), summary: vi.fn() };
  const cancellations = { cancel: vi.fn(async () => ({ subscriptionId: 's1' })) };
  const config = { get: vi.fn(), update: vi.fn() };
  const controller = new BillingLifecycleController(
    refunds as unknown as RefundService,
    cancellations as unknown as CancellationService,
    config as unknown as BillingConfigService,
  );
  return { controller, refunds, cancellations, config };
};

describe('BillingLifecycleController (042 — T051)', () => {
  it('maps the Idempotency-Key header to the refundIntentKey', async () => {
    const { controller, refunds } = build();
    await controller.refund(user, 'pay-1', { amountCents: 5000 }, 'idem-123');
    expect(refunds.refund).toHaveBeenCalledWith(
      user,
      expect.objectContaining({
        paymentId: 'pay-1',
        refundIntentKey: 'idem-123',
        amountCents: 5000,
      }),
    );
  });

  it('rejects a refund without an Idempotency-Key (422)', () => {
    const { controller } = build();
    // The guard throws synchronously before any await.
    expect(() => controller.refund(user, 'pay-1', {}, undefined)).toThrow(ValidationFailedError);
    expect(() => controller.refund(user, 'pay-1', {}, '')).toThrow(ValidationFailedError);
  });

  it('passes the cancel policy + refundUnused through to the service', async () => {
    const { controller, cancellations } = build();
    await controller.cancel(user, 'sub-1', { policy: 'immediate', refundUnused: true });
    expect(cancellations.cancel).toHaveBeenCalledWith(
      user,
      'sub-1',
      expect.objectContaining({ policy: 'immediate', refundUnused: true }),
    );
  });

  it('delegates config get/update to the service', async () => {
    const { controller, config } = build();
    await controller.getConfig(user);
    await controller.updateConfig(user, { graceDays: 10 });
    expect(config.get).toHaveBeenCalledWith(user);
    expect(config.update).toHaveBeenCalledWith(user, { graceDays: 10 });
  });
});
