import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { z } from '@repo/conferencing-domain';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsISO8601,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  Min,
} from 'class-validator';

// ============================================================================
// Admin (control-plane) request DTOs — @OrgScoped + @RequirePermission.
// ============================================================================

const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,98}[a-z0-9])?$/;

export class CreateBookablePageRequestDto {
  @ApiProperty({
    type: 'string',
    minLength: 1,
    maxLength: 100,
    description: 'Public path segment (lowercase, hyphenated)',
  })
  @IsString()
  @Matches(SLUG_PATTERN, { message: 'slug must be lowercase alphanumeric with hyphens' })
  slug!: string;

  @ApiProperty({ type: 'string', minLength: 1, maxLength: 200 })
  @IsString()
  @Length(1, 200)
  title!: string;

  @ApiPropertyOptional({ type: 'string', maxLength: 2000 })
  @IsOptional()
  @IsString()
  @Length(0, 2000)
  description?: string;

  @ApiProperty({ type: 'integer', minimum: 1, maximum: 1440 })
  @IsInt()
  @Min(1)
  @Max(1440)
  durationMinutes!: number;

  @ApiProperty({ type: 'integer', minimum: 0, description: 'Booking price in minor units (paise)' })
  @IsInt()
  @Min(0)
  priceMinor!: number;

  @ApiProperty({ type: 'boolean', description: 'Require payment at booking before confirming' })
  @IsBoolean()
  requirePaymentAtBooking!: boolean;

  @ApiProperty({ type: 'integer', minimum: 0, description: 'No-show fee in minor units' })
  @IsInt()
  @Min(0)
  noShowFeeMinor!: number;

  @ApiProperty({ type: 'integer', minimum: 0, description: 'Late-cancel fee in minor units' })
  @IsInt()
  @Min(0)
  lateCancelFeeMinor!: number;

  @ApiProperty({
    type: 'integer',
    minimum: 0,
    maximum: 10080,
    description: 'Late-cancel window (minutes before the slot)',
  })
  @IsInt()
  @Min(0)
  @Max(10080)
  lateCancelWindowMinutes!: number;
}

export class OpenSlotsRequestDto {
  @ApiProperty({
    type: 'string',
    format: 'date-time',
    isArray: true,
    description: 'Slot start times to open',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @IsISO8601({}, { each: true })
  startsAt!: string[];
}

// ============================================================================
// Public (client) request DTOs — @Public, raw PRISMA, org from the path slug.
// ============================================================================

export class ReserveBookingRequestDto {
  @ApiProperty({ type: 'string', format: 'uuid', description: 'The open slot to reserve' })
  @IsString()
  @Length(1, 64)
  slotId!: string;

  @ApiProperty({
    type: 'string',
    minLength: 1,
    maxLength: 80,
    description: 'Claimed display name — the ONLY required client field',
  })
  @IsString()
  @Length(1, 80)
  clientName!: string;

  @ApiPropertyOptional({
    type: 'string',
    maxLength: 200,
    description: 'Opaque contact label — never raw PII beyond a label',
  })
  @IsOptional()
  @IsString()
  @Length(0, 200)
  clientContactRef?: string;

  @ApiProperty({
    type: 'string',
    minLength: 1,
    maxLength: 200,
    description: 'Client-supplied idempotency key — replays return the same booking',
  })
  @IsString()
  @Length(1, 200)
  idempotencyKey!: string;
}

export class WaitlistRequestDto {
  @ApiProperty({ type: 'string', format: 'uuid', description: 'The taken slot to wait for' })
  @IsString()
  @Length(1, 64)
  slotId!: string;

  @ApiProperty({ type: 'string', minLength: 1, maxLength: 80 })
  @IsString()
  @Length(1, 80)
  clientName!: string;

  @ApiPropertyOptional({ type: 'string', maxLength: 200 })
  @IsOptional()
  @IsString()
  @Length(0, 200)
  clientContactRef?: string;
}

// ============================================================================
// View / response DTOs.
// ============================================================================

export class PublicSlotDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  startsAt!: string;
}

export class PublicBookablePageDto {
  @ApiProperty({ type: 'string' })
  slug!: string;

  @ApiProperty({ type: 'string' })
  title!: string;

  @ApiProperty({ type: 'string', nullable: true })
  description!: string | null;

  @ApiProperty({ type: 'integer' })
  durationMinutes!: number;

  @ApiProperty({ type: 'integer', description: 'Booking price in minor units' })
  priceMinor!: number;

  @ApiProperty({ type: 'string' })
  currency!: string;

  @ApiProperty({ type: 'boolean' })
  requirePaymentAtBooking!: boolean;

  @ApiProperty({ type: PublicSlotDto, isArray: true, description: 'Open slots only' })
  openSlots!: PublicSlotDto[];
}

export class ProcessorOrderDto {
  @ApiProperty({ type: 'string' })
  orderId!: string;

  @ApiProperty({ type: 'integer' })
  amountMinor!: number;

  @ApiProperty({ type: 'string' })
  currency!: string;
}

export class ReserveBookingResponseDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  bookingId!: string;

  @ApiProperty({ type: 'string', enum: ['PENDING_PAYMENT', 'CONFIRMED'] })
  status!: 'PENDING_PAYMENT' | 'CONFIRMED';

  @ApiProperty({
    type: ProcessorOrderDto,
    nullable: true,
    description: 'The processor order when payment is required; null otherwise',
  })
  order!: ProcessorOrderDto | null;
}

export class WaitlistResponseDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  waitlistEntryId!: string;

  @ApiProperty({ type: 'integer', description: 'FIFO position (1-based)' })
  position!: number;
}

export class WebhookAckDto {
  @ApiProperty({ type: 'boolean' })
  received!: boolean;

  @ApiProperty({ type: 'boolean' })
  applied!: boolean;

  @ApiProperty({ type: 'string' })
  eventId!: string;
}

export class BookablePageAdminDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string' })
  slug!: string;

  @ApiProperty({ type: 'string' })
  title!: string;

  @ApiProperty({ type: 'string', enum: ['DRAFT', 'PUBLISHED', 'UNPUBLISHED'] })
  status!: string;

  @ApiProperty({ type: 'string', format: 'uuid' })
  practitionerAccountId!: string;

  @ApiProperty({ type: 'integer' })
  durationMinutes!: number;

  @ApiProperty({ type: 'integer' })
  priceMinor!: number;

  @ApiProperty({ type: 'boolean' })
  requirePaymentAtBooking!: boolean;
}

export class SlotAdminDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  startsAt!: string;

  @ApiProperty({ type: 'string', enum: ['OPEN', 'HELD', 'BOOKED', 'CANCELLED'] })
  status!: string;
}

export class OpenSlotsResponseDto {
  @ApiProperty({ type: SlotAdminDto, isArray: true })
  slots!: SlotAdminDto[];
}

export class BookingAdminDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string', format: 'uuid' })
  slotId!: string;

  @ApiProperty({ type: 'string' })
  clientName!: string;

  @ApiProperty({
    type: 'string',
    enum: ['PENDING_PAYMENT', 'CONFIRMED', 'CANCELLED', 'NO_SHOW', 'WAITLISTED'],
  })
  status!: string;

  @ApiProperty({ type: 'string', format: 'uuid', nullable: true })
  meetingId!: string | null;

  @ApiProperty({ type: 'integer' })
  priceMinor!: number;
}

export class BookingListResponseDto {
  @ApiProperty({ type: BookingAdminDto, isArray: true })
  items!: BookingAdminDto[];
}

export class WaitlistEntryAdminDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string', format: 'uuid' })
  slotId!: string;

  @ApiProperty({ type: 'integer' })
  position!: number;

  @ApiProperty({ type: 'string' })
  clientName!: string;

  @ApiProperty({ type: 'string', enum: ['ACTIVE', 'PROMOTED', 'CANCELLED'] })
  status!: string;
}

export class WaitlistListResponseDto {
  @ApiProperty({ type: WaitlistEntryAdminDto, isArray: true })
  items!: WaitlistEntryAdminDto[];
}

export class ChargeFeeResponseDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  bookingId!: string;

  @ApiProperty({ type: 'string', enum: ['CANCELLED', 'NO_SHOW'] })
  status!: string;

  @ApiProperty({
    type: 'string',
    enum: ['NO_SHOW_FEE', 'LATE_CANCEL_FEE', 'NONE'],
    description: 'The fee charged (server-authoritative)',
  })
  feeKind!: string;

  @ApiProperty({ type: 'integer', description: 'The fee amount in minor units (0 if none)' })
  feeAmountMinor!: number;
}

// ============================================================================
// Zod schema for the inbound collection-webhook payload (external boundary).
// Validates + rejects malformed/extra-field bodies (forbidNonWhitelisted parity).
// ============================================================================

export const bookingWebhookEventSchema = z
  .object({
    id: z.string().min(1),
    type: z.string().min(1),
    created_at: z.number().int().nonnegative(),
    payload: z
      .object({
        orderRef: z.string().min(1),
        paymentRef: z.string().min(1),
        amountMinor: z.number().int().nonnegative().optional(),
        paymentMethodToken: z.string().min(1).optional(),
      })
      .strict(),
  })
  .strict();

export type BookingWebhookEvent = z.infer<typeof bookingWebhookEventSchema>;
