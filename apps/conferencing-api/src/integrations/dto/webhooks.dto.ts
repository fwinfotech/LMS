import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayNotEmpty,
  ArrayUnique,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUrl,
} from 'class-validator';

import { CursorPaginationQueryDto } from '../../common/pagination.js';

const SUBSCRIPTION_STATUSES = ['ENABLED', 'DISABLED'] as const;
const DELIVERY_STATUSES = ['PENDING', 'RETRYING', 'DELIVERED', 'FAILED'] as const;

export type WebhookSubscriptionStatusValue = (typeof SUBSCRIPTION_STATUSES)[number];
export type WebhookDeliveryStatusValue = (typeof DELIVERY_STATUSES)[number];

/** The POST (register) body (contracts/webhooks.md). eventTypes catalog-validated in the service. */
export class CreateWebhookSubscriptionDto {
  @ApiProperty({ type: 'string', format: 'uri' })
  @IsUrl({ require_tld: false })
  url!: string;

  @ApiProperty({ type: 'string', isArray: true })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsString({ each: true })
  eventTypes!: string[];
}

/** The PATCH :id body (all optional). */
export class UpdateWebhookSubscriptionDto {
  @ApiPropertyOptional({ type: 'string', format: 'uri' })
  @IsOptional()
  @IsUrl({ require_tld: false })
  url?: string;

  @ApiPropertyOptional({ type: 'string', isArray: true })
  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @ArrayUnique()
  @IsString({ each: true })
  eventTypes?: string[];

  @ApiPropertyOptional({ type: 'string', enum: SUBSCRIPTION_STATUSES })
  @IsOptional()
  @IsIn(SUBSCRIPTION_STATUSES)
  status?: WebhookSubscriptionStatusValue;
}

/** The 201 (register) response WITH the once-shown signing secret. */
export class IssuedWebhookSubscriptionDto {
  @ApiProperty({ type: 'string' })
  id!: string;

  @ApiProperty({ type: 'string', format: 'uri' })
  url!: string;

  @ApiProperty({ type: 'string', isArray: true })
  eventTypes!: string[];

  @ApiProperty({ type: 'string', enum: SUBSCRIPTION_STATUSES })
  status!: WebhookSubscriptionStatusValue;

  @ApiProperty({
    type: 'string',
    description: 'The signing secret — shown exactly once, never re-readable.',
  })
  signingSecret!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;
}

/** A subscription list/item — NEVER the secret. */
export class WebhookSubscriptionItemDto {
  @ApiProperty({ type: 'string' })
  id!: string;

  @ApiProperty({ type: 'string', format: 'uri' })
  url!: string;

  @ApiProperty({ type: 'string', isArray: true })
  eventTypes!: string[];

  @ApiProperty({ type: 'string', enum: SUBSCRIPTION_STATUSES })
  status!: WebhookSubscriptionStatusValue;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;
}

export class WebhookSubscriptionListDto {
  @ApiProperty({ type: WebhookSubscriptionItemDto, isArray: true })
  items!: WebhookSubscriptionItemDto[];

  @ApiProperty({ type: 'string', nullable: true })
  nextCursor!: string | null;
}

/** The event catalog response. */
export class EventCatalogDto {
  @ApiProperty({ type: 'string', isArray: true })
  eventTypes!: string[];
}

/** One delivery-attempt detail. */
export class WebhookDeliveryAttemptDto {
  @ApiProperty({ type: 'number' })
  attemptNumber!: number;

  @ApiProperty({ type: 'number', nullable: true })
  responseCode!: number | null;

  @ApiProperty({ type: 'string' })
  outcome!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  occurredAt!: string;
}

/** A delivery log item. */
export class WebhookDeliveryItemDto {
  @ApiProperty({ type: 'string' })
  id!: string;

  @ApiProperty({ type: 'string' })
  subscriptionId!: string;

  @ApiProperty({ type: 'string' })
  eventType!: string;

  @ApiProperty({ type: 'string' })
  idempotencyKey!: string;

  @ApiProperty({ type: 'string', enum: DELIVERY_STATUSES })
  status!: WebhookDeliveryStatusValue;

  @ApiProperty({ type: 'number' })
  attempt!: number;

  @ApiProperty({ type: 'number', nullable: true })
  lastResponseCode!: number | null;

  @ApiProperty({ type: 'string', format: 'date-time', nullable: true })
  deliveredAt!: string | null;

  @ApiProperty({ type: 'string', format: 'date-time', nullable: true })
  failedAt!: string | null;

  @ApiProperty({ type: 'string', nullable: true })
  replayOfDeliveryId!: string | null;

  @ApiProperty({ type: 'string', format: 'date-time' })
  createdAt!: string;
}

export class WebhookDeliveryListDto {
  @ApiProperty({ type: WebhookDeliveryItemDto, isArray: true })
  items!: WebhookDeliveryItemDto[];

  @ApiProperty({ type: 'string', nullable: true })
  nextCursor!: string | null;
}

/** A delivery detail (with attempts + the payload). */
export class WebhookDeliveryDetailDto extends WebhookDeliveryItemDto {
  @ApiProperty({ type: 'object', additionalProperties: true })
  payload!: Record<string, unknown>;

  @ApiProperty({ type: WebhookDeliveryAttemptDto, isArray: true })
  attempts!: WebhookDeliveryAttemptDto[];
}

/** The replay acknowledgement (202). */
export class ReplayAckDto {
  @ApiProperty({ type: 'string' })
  deliveryId!: string;

  @ApiProperty({ type: 'string' })
  replayOfDeliveryId!: string;

  @ApiProperty({ type: 'string', enum: DELIVERY_STATUSES })
  status!: WebhookDeliveryStatusValue;
}

/** Filters for the delivery log. */
export class ListDeliveriesQueryDto extends CursorPaginationQueryDto {
  @ApiPropertyOptional({ type: 'string' })
  @IsOptional()
  @IsString()
  subscriptionId?: string;

  @ApiPropertyOptional({ type: 'string', enum: DELIVERY_STATUSES })
  @IsOptional()
  @IsIn(DELIVERY_STATUSES)
  status?: WebhookDeliveryStatusValue;

  @ApiPropertyOptional({ type: 'string' })
  @IsOptional()
  @IsString()
  eventType?: string;
}

export { DELIVERY_STATUSES, SUBSCRIPTION_STATUSES };
