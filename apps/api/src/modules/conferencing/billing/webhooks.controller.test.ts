import type { Request } from 'express';
import { describe, expect, it, vi } from 'vitest';

import { WebhooksController } from './webhooks.controller';
import type { WebhooksService } from './webhooks.service';

/**
 * Review — the webhook HMAC must be verified over the EXACT received bytes (req.rawBody), not a
 * re-serialization of the parsed body (which would never match a real processor's signature).
 */
describe('WebhooksController — verifies over the raw request bytes', () => {
  const make = () => {
    const handle = vi.fn().mockResolvedValue({ received: true });
    return { handle, controller: new WebhooksController({ handle } as unknown as WebhooksService) };
  };

  it('forwards req.rawBody verbatim to the service (not JSON.stringify of the parsed body)', async () => {
    const { handle, controller } = make();
    // Whitespace + key order that JSON.stringify(parsed) would NOT reproduce.
    const raw = '{ "b": 2,\n  "a": 1 }';
    const req = { rawBody: Buffer.from(raw, 'utf8') } as Request & { rawBody?: Buffer };

    await controller.receive('razorpay', 'sig-123', req);

    expect(handle).toHaveBeenCalledWith('razorpay', raw, 'sig-123');
  });

  it('falls back to an empty body string when no raw body was captured', async () => {
    const { handle, controller } = make();
    await controller.receive('razorpay', undefined, {} as Request & { rawBody?: Buffer });
    expect(handle).toHaveBeenCalledWith('razorpay', '', '');
  });
});
