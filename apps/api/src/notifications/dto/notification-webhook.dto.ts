import { ApiProperty } from '@nestjs/swagger';
import { z } from 'zod';

/**
 * T053 — the provider delivery/bounce webhook boundary (R9, Zod-validated BEFORE
 * any business logic). The provider echoes back the stored `providerMessageId`; the
 * handler reconciles that send's status idempotently and never creates a row.
 */
export const notificationWebhookSchema = z
  .object({
    event: z.enum(['delivered', 'bounced', 'failed']),
    providerMessageId: z.string().min(1),
    occurredAt: z.string().min(1),
    reason: z.string().max(500).optional(),
  })
  .strict();

export type NotificationWebhookPayload = z.infer<typeof notificationWebhookSchema>;

/** The webhook ack (applied = status advanced; noop = duplicate/stale; ignored = unknown id). */
export class NotificationWebhookAckDto {
  @ApiProperty({ type: 'string', enum: ['applied', 'noop', 'ignored'] })
  status!: 'applied' | 'noop' | 'ignored';
}
