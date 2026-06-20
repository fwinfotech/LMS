import { createHmac, timingSafeEqual } from 'node:crypto';

import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';
import { UnauthorizedError, ValidationFailedError } from '@repo/shared-kernel';
import { z } from 'zod';

import { AppConfigService } from '../../../../config/app-config.service';
import { IngestDeliverabilityFeedback } from '../../application/ingest-deliverability-feedback.use-case';

const db = () => getClient('primary');

const REPLAY_TOLERANCE_SEC = 300;

/** Zod boundary schema for the provider deliverability callback (Art. XVIII). */
const CallbackSchema = z.object({
  providerEventId: z.string().min(1),
  type: z.enum(['bounce', 'complaint']),
  channel: z.enum(['email', 'push']),
  address: z.string().min(1),
  providerMessageId: z.string().min(1).optional(),
  timestamp: z.number().int(),
  signature: z.string().min(1),
});

export interface ProviderCallbackRequest {
  readonly provider: string;
  readonly tenantId: string | null;
  readonly body: unknown;
}

const isP2002 = (e: unknown): boolean =>
  typeof e === 'object' && e !== null && 'code' in e && (e as { code?: unknown }).code === 'P2002';

/**
 * 033 — Provider deliverability callback ingestion (FR-007, Art. XVIII). Rides 028's inbound pattern:
 *  1. Zod-validate the payload at the boundary (422 on failure).
 *  2. HMAC-SHA256 signature + replay-window verification (401 on stale/bad signature).
 *  3. Dedup on (source=provider, externalId=providerEventId) via `inbound_webhook_event` (P2002 swallowed
 *     → a redelivery is a safe no-op).
 *  4. Delegate the bounce/complaint to IngestDeliverabilityFeedback (suppression + attempt status).
 */
@Injectable()
export class ProviderCallbackAdapter {
  constructor(
    private readonly ingest: IngestDeliverabilityFeedback,
    private readonly config: AppConfigService,
  ) {}

  async handle(req: ProviderCallbackRequest): Promise<void> {
    const parsed = CallbackSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new ValidationFailedError('Invalid provider callback payload', [
        { field: 'body', message: 'callback_schema_invalid' },
      ]);
    }
    const dto = parsed.data;

    this.verifySignature(dto);

    // Dedup: a duplicate (provider, providerEventId) is a safe no-op (redelivery).
    try {
      await db().inboundWebhookEvent.create({
        data: {
          tenantId: req.tenantId,
          source: req.provider,
          externalId: dto.providerEventId,
          eventType: `deliverability.${dto.type}`,
        },
      });
    } catch (e) {
      if (isP2002(e)) return; // already processed — idempotent
      throw e;
    }

    await this.ingest.ingest({
      tenantId: req.tenantId ?? '',
      providerEventId: dto.providerEventId,
      type: dto.type,
      channel: dto.channel,
      address: dto.address,
      providerMessageId: dto.providerMessageId,
    });
  }

  private verifySignature(dto: z.infer<typeof CallbackSchema>): void {
    const nowSec = Math.floor(Date.now() / 1000);
    if (
      !Number.isFinite(dto.timestamp) ||
      Math.abs(nowSec - dto.timestamp) > REPLAY_TOLERANCE_SEC
    ) {
      throw new UnauthorizedError('Provider callback timestamp outside the replay window');
    }
    // The signed body binds the timestamp to the canonical event payload (without the signature itself).
    const signed = `${dto.timestamp}.${canonical(dto)}`;
    const expected = createHmac('sha256', this.config.notificationsCallbackSigningSecret)
      .update(signed)
      .digest('hex');
    if (!safeEqualHex(expected, dto.signature)) {
      throw new UnauthorizedError('Invalid provider callback signature');
    }
  }
}

/** Canonical signing body — the payload fields excluding the signature, in a stable key order. */
export const canonical = (dto: z.infer<typeof CallbackSchema>): string =>
  JSON.stringify({
    providerEventId: dto.providerEventId,
    type: dto.type,
    channel: dto.channel,
    address: dto.address,
    providerMessageId: dto.providerMessageId ?? null,
  });

const safeEqualHex = (a: string, b: string): boolean => {
  if (a.length !== b.length) return false;
  try {
    return timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
  } catch {
    return false;
  }
};
