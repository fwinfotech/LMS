import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/** Display-only payment-method hint — NEVER a card number. */
export class PaymentMethodHintDto {
  @ApiPropertyOptional({ type: 'string', nullable: true })
  brand!: string | null;

  @ApiPropertyOptional({ type: 'string', nullable: true })
  last4!: string | null;
}

/** A downgrade-conflict notice (clamp-forward; FR-007). */
export class DowngradeNoticeDto {
  @ApiProperty({ type: 'string', isArray: true })
  exceeds!: string[];

  @ApiProperty({ type: 'string', example: 'clamp_forward' })
  policy!: string;
}

export class SubscriptionViewDto {
  @ApiPropertyOptional({ type: 'string', nullable: true })
  planKey!: string | null;

  @ApiProperty({ type: 'string', example: 'TRIALING' })
  status!: string;

  @ApiProperty({ type: 'number' })
  seats!: number;

  @ApiProperty({ type: 'number' })
  seatAllowance!: number;

  @ApiProperty({ type: 'number' })
  activeMembers!: number;

  @ApiPropertyOptional({ type: 'string', format: 'date-time', nullable: true })
  trialEndsAt!: string | null;

  @ApiPropertyOptional({ type: 'string', format: 'date-time', nullable: true })
  currentPeriodStart!: string | null;

  @ApiPropertyOptional({ type: 'string', format: 'date-time', nullable: true })
  currentPeriodEnd!: string | null;

  @ApiPropertyOptional({ type: 'string', format: 'date-time', nullable: true })
  pastDueSince!: string | null;

  @ApiProperty({ type: 'boolean' })
  hasPaymentMethod!: boolean;

  @ApiPropertyOptional({ type: PaymentMethodHintDto, nullable: true })
  paymentMethodHint!: PaymentMethodHintDto | null;

  @ApiPropertyOptional({ type: DowngradeNoticeDto, nullable: true })
  downgradeNotice?: DowngradeNoticeDto | null;
}

export class SeatGrantViewDto {
  @ApiProperty({ type: 'string' })
  id!: string;

  @ApiProperty({ type: 'string', example: 'TEMPORARY' })
  type!: string;

  @ApiProperty({ type: 'string', example: 'ACTIVE' })
  status!: string;

  @ApiProperty({ type: 'number' })
  seats!: number;

  @ApiProperty({ type: 'string', format: 'date-time' })
  startsAt!: string;

  @ApiPropertyOptional({ type: 'string', format: 'date-time', nullable: true })
  expiresAt!: string | null;

  @ApiPropertyOptional({ type: 'string', nullable: true })
  reason!: string | null;
}

export class SeatsViewDto {
  @ApiProperty({ type: 'number' })
  baseSeats!: number;

  @ApiProperty({ type: 'number' })
  seatAllowance!: number;

  @ApiProperty({ type: 'number' })
  activeMembers!: number;

  @ApiProperty({ type: SeatGrantViewDto, isArray: true })
  grants!: SeatGrantViewDto[];
}

export class SeatGrantRevokedDto {
  @ApiProperty({ type: 'string' })
  id!: string;

  @ApiProperty({ type: 'string', example: 'REVOKED' })
  status!: string;

  @ApiPropertyOptional({ type: 'string', format: 'date-time', nullable: true })
  revokedAt!: string | null;
}

export class EntitlementLimitsDto {
  @ApiPropertyOptional({ type: 'number', nullable: true })
  maxDurationMinutes!: number | null;

  @ApiPropertyOptional({ type: 'number', nullable: true })
  maxConcurrentActiveMeetings!: number | null;

  @ApiPropertyOptional({ type: 'number', nullable: true })
  maxRoomParticipants!: number | null;

  @ApiPropertyOptional({ type: 'number', nullable: true })
  maxMediaParticipants!: number | null;

  @ApiPropertyOptional({ type: 'number', nullable: true })
  fileMaxSizeBytes!: number | null;

  @ApiPropertyOptional({ type: 'string', isArray: true, nullable: true })
  fileAllowedMimeTypes!: string[] | null;

  @ApiPropertyOptional({ type: 'number', nullable: true })
  maxSeats!: number | null;
}

export class EntitlementsViewDto {
  @ApiProperty({ type: 'string', example: 'ACTIVE' })
  status!: string;

  @ApiProperty({ type: 'number' })
  seatAllowance!: number;

  @ApiProperty({ type: EntitlementLimitsDto })
  limits!: EntitlementLimitsDto;

  @ApiProperty({ type: 'string', isArray: true })
  features!: string[];
}

export class PlanCatalogItemDto {
  @ApiProperty({ type: 'string' })
  key!: string;

  @ApiProperty({ type: 'string' })
  name!: string;

  @ApiPropertyOptional({ type: 'string', nullable: true })
  description!: string | null;

  @ApiPropertyOptional({ type: 'string', nullable: true })
  vertical!: string | null;

  @ApiProperty({ type: 'string', example: 'MONTH' })
  interval!: string;

  @ApiProperty({ type: 'number' })
  perSeatPriceMinor!: number;

  @ApiProperty({ type: 'number' })
  flatPriceMinor!: number;

  @ApiProperty({ type: 'number' })
  baseSeats!: number;

  @ApiProperty({ type: 'object', additionalProperties: true })
  entitlements!: Record<string, unknown>;
}

export class AddOnCatalogItemDto {
  @ApiProperty({ type: 'string' })
  key!: string;

  @ApiProperty({ type: 'string' })
  name!: string;

  @ApiPropertyOptional({ type: 'string', nullable: true })
  description!: string | null;

  @ApiProperty({ type: 'number' })
  priceMinor!: number;

  @ApiProperty({ type: 'object', additionalProperties: true })
  entitlements!: Record<string, unknown>;
}

export class PlanCatalogDto {
  @ApiProperty({ type: 'string', example: 'INR' })
  currency!: string;

  @ApiProperty({ type: PlanCatalogItemDto, isArray: true })
  plans!: PlanCatalogItemDto[];

  @ApiProperty({ type: AddOnCatalogItemDto, isArray: true })
  addOns!: AddOnCatalogItemDto[];
}

export class AddOnItemDto {
  @ApiProperty({ type: 'string' })
  key!: string;

  @ApiProperty({ type: 'string' })
  name!: string;

  @ApiProperty({ type: 'number' })
  priceMinor!: number;

  @ApiProperty({ type: 'string', example: 'ENABLED' })
  status!: string;

  @ApiProperty({ type: 'string', isArray: true })
  features!: string[];
}

export class AddOnsListDto {
  @ApiProperty({ type: AddOnItemDto, isArray: true })
  items!: AddOnItemDto[];
}

export class InvoiceLineItemDto {
  @ApiProperty({ type: 'string' })
  description!: string;

  @ApiProperty({ type: 'number' })
  quantity!: number;

  @ApiProperty({ type: 'number' })
  unitPriceMinor!: number;

  @ApiProperty({ type: 'number' })
  amountMinor!: number;

  // Feature 024 — per-line GST split (round-then-sum). Defaults to 0 on pre-024 rows.
  @ApiProperty({ type: 'number' })
  taxRatePercent!: number;

  @ApiProperty({ type: 'number' })
  cgstMinor!: number;

  @ApiProperty({ type: 'number' })
  sgstMinor!: number;

  @ApiProperty({ type: 'number' })
  igstMinor!: number;
}

export class InvoiceSummaryDto {
  @ApiProperty({ type: 'string' })
  id!: string;

  @ApiProperty({ type: 'string' })
  invoiceNumber!: string;

  @ApiProperty({ type: 'string', example: 'ISSUED' })
  status!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  periodStart!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  periodEnd!: string;

  @ApiProperty({ type: 'string', example: 'INR' })
  currency!: string;

  @ApiProperty({ type: 'number' })
  subtotalMinor!: number;

  @ApiProperty({ type: 'number' })
  taxRatePercent!: number;

  @ApiProperty({ type: 'number' })
  taxAmountMinor!: number;

  @ApiProperty({ type: 'number' })
  totalMinor!: number;

  @ApiPropertyOptional({ type: 'string', nullable: true })
  gstin!: string | null;

  @ApiPropertyOptional({ type: 'string', nullable: true })
  placeOfSupply!: string | null;

  // Feature 024 — the GST split + supplier/place-of-supply snapshot + FY series. Additive;
  // pre-024 invoices surface zeros / nulls (isInterState=false).
  @ApiProperty({ type: 'boolean' })
  isInterState!: boolean;

  @ApiProperty({ type: 'number' })
  cgstMinor!: number;

  @ApiProperty({ type: 'number' })
  sgstMinor!: number;

  @ApiProperty({ type: 'number' })
  igstMinor!: number;

  @ApiPropertyOptional({ type: 'string', nullable: true })
  supplierGstin!: string | null;

  @ApiPropertyOptional({ type: 'string', nullable: true })
  supplierStateCode!: string | null;

  @ApiPropertyOptional({ type: 'string', nullable: true })
  placeOfSupplyStateCode!: string | null;

  @ApiPropertyOptional({ type: 'string', nullable: true })
  financialYear!: string | null;

  @ApiProperty({ type: 'string', format: 'date-time' })
  issuedAt!: string;
}

export class InvoiceDocumentDto extends InvoiceSummaryDto {
  @ApiProperty({ type: InvoiceLineItemDto, isArray: true })
  lineItems!: InvoiceLineItemDto[];
}

export class InvoiceListDto {
  @ApiProperty({ type: InvoiceSummaryDto, isArray: true })
  items!: InvoiceSummaryDto[];

  @ApiPropertyOptional({ type: 'string', nullable: true })
  nextCursor!: string | null;
}

export class WebhookAckDto {
  @ApiProperty({ type: 'boolean' })
  received!: boolean;

  @ApiProperty({ type: 'boolean' })
  applied!: boolean;

  @ApiProperty({ type: 'string' })
  eventId!: string;
}
