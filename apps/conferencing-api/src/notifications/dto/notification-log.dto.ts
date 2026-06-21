import { ApiProperty } from '@nestjs/swagger';

import type { NotificationKindValue } from './notification-template.dto.js';
import { NOTIFICATION_KINDS } from './notification-template.dto.js';

export type { NotificationKindValue };

export const NOTIFICATION_STATUSES = [
  'RENDERED',
  'SENT',
  'DEDUPED',
  'SUPPRESSED',
  'DELIVERED',
  'BOUNCED',
  'FAILED',
] as const;
export type NotificationStatusValue = (typeof NOTIFICATION_STATUSES)[number];

export const NOTIFICATION_CHANNELS = ['EMAIL', 'SMS', 'PUSH', 'WHATSAPP'] as const;
export type NotificationChannelValue = (typeof NOTIFICATION_CHANNELS)[number];

/** One delivery-log list item (NO renderedBody in the list — get-one carries it). */
export class NotificationLogItemDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string', enum: NOTIFICATION_KINDS })
  kind!: NotificationKindValue;

  @ApiProperty({ type: 'string', enum: NOTIFICATION_CHANNELS })
  channel!: NotificationChannelValue;

  @ApiProperty({ type: 'string' })
  state!: string;

  @ApiProperty({ type: 'string' })
  locale!: string;

  @ApiProperty({ type: 'string', enum: NOTIFICATION_STATUSES })
  status!: NotificationStatusValue;

  @ApiProperty({ type: 'string' })
  dedupeKey!: string;

  @ApiProperty({ type: 'string' })
  sourceRef!: string;

  @ApiProperty({ type: 'string' })
  recipientRef!: string;

  @ApiProperty({ type: 'string', nullable: true })
  recipientDisplayName!: string | null;

  @ApiProperty({ type: 'string', nullable: true })
  reason!: string | null;

  @ApiProperty({ type: 'string' })
  correlationId!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;
}

/** The paginated delivery-log list. */
export class NotificationLogListDto {
  @ApiProperty({ type: NotificationLogItemDto, isArray: true })
  items!: NotificationLogItemDto[];

  @ApiProperty({ type: 'string', nullable: true })
  nextCursor!: string | null;
}

/** A single delivery-log entry (adds the rendered content + provider markers). */
export class NotificationLogEntryDto extends NotificationLogItemDto {
  @ApiProperty({ type: 'string', nullable: true })
  renderedSubject!: string | null;

  @ApiProperty({ type: 'string', nullable: true })
  renderedBody!: string | null;

  @ApiProperty({ type: 'string', nullable: true })
  providerMessageId!: string | null;

  @ApiProperty({ type: 'string', format: 'date-time', nullable: true })
  lastWebhookAt!: string | null;
}
