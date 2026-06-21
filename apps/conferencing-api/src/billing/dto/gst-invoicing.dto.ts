import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

/**
 * Feature 024 (T014) — GST-invoicing boundary DTOs. class-validator-validated at the global
 * ValidationPipe (whitelist + forbidNonWhitelisted); explicit @ApiProperty type: (tsx/esbuild
 * emit no decorator metadata). The GSTIN regex + 2-digit state codes are format-checked here.
 */

/** A 15-char GSTIN: 2-digit state code + 10-char PAN + entity/Z/checksum. */
const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;
/** A 2-digit GST state code (01–37 etc.); the format check (range is GSTN's concern). */
const STATE_CODE_REGEX = /^[0-9]{2}$/;

const MAX_NAME_LEN = 200;
const MAX_REASON_LEN = 500;
const MAX_DESC_LEN = 300;

/** PUT /orgs/:orgId/billing/gst-profile — set/replace the per-org GST profile. */
export class SetGstProfileDto {
  @ApiProperty({ type: 'string', maxLength: MAX_NAME_LEN, example: 'Acme Therapy LLP' })
  @IsString()
  @MaxLength(MAX_NAME_LEN)
  supplierLegalName!: string;

  @ApiProperty({ type: 'string', example: '27AAACA1234A1Z5' })
  @IsString()
  @Matches(GSTIN_REGEX, { message: 'supplierGstin must be a valid 15-character GSTIN' })
  supplierGstin!: string;

  @ApiProperty({ type: 'string', example: '27', description: '2-digit GST state code' })
  @IsString()
  @Matches(STATE_CODE_REGEX, { message: 'supplierStateCode must be a 2-digit state code' })
  supplierStateCode!: string;

  @ApiPropertyOptional({ type: 'string', nullable: true, example: '29AAACA1234A1Z5' })
  @IsOptional()
  @IsString()
  @Matches(GSTIN_REGEX, { message: 'customerGstin must be a valid 15-character GSTIN' })
  customerGstin?: string;

  @ApiProperty({ type: 'string', example: '29', description: '2-digit place-of-supply state code' })
  @IsString()
  @Matches(STATE_CODE_REGEX, {
    message: 'placeOfSupplyStateCode must be a 2-digit state code',
  })
  placeOfSupplyStateCode!: string;
}

/** A credit-note line — what is being credited (amounts in minor units). */
export class CreditNoteLineDto {
  @ApiProperty({ type: 'string', maxLength: MAX_DESC_LEN, example: 'Refund — March base fee' })
  @IsString()
  @MaxLength(MAX_DESC_LEN)
  description!: string;

  @ApiProperty({ type: 'number', minimum: 1, example: 1 })
  @IsInt()
  @Min(1)
  @Max(1_000_000)
  quantity!: number;

  @ApiProperty({ type: 'number', minimum: 0, example: 99900, description: 'minor units (paise)' })
  @IsInt()
  @Min(0)
  @Max(1_000_000_000)
  unitPriceMinor!: number;
}

/** POST /orgs/:orgId/billing/invoices/:invoiceId/credit-notes — issue a credit note. */
export class IssueCreditNoteDto {
  @ApiPropertyOptional({
    type: 'string',
    maxLength: MAX_REASON_LEN,
    example: 'Service cancelled mid-period',
  })
  @IsOptional()
  @IsString()
  @MaxLength(MAX_REASON_LEN)
  reason?: string;

  @ApiProperty({ type: CreditNoteLineDto, isArray: true })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => CreditNoteLineDto)
  lines!: CreditNoteLineDto[];
}

// --- Response views ----------------------------------------------------------

export class GstProfileViewDto {
  @ApiProperty({ type: 'string' })
  supplierLegalName!: string;

  @ApiProperty({ type: 'string' })
  supplierGstin!: string;

  @ApiProperty({ type: 'string' })
  supplierStateCode!: string;

  @ApiPropertyOptional({ type: 'string', nullable: true })
  customerGstin!: string | null;

  @ApiProperty({ type: 'string' })
  placeOfSupplyStateCode!: string;

  @ApiPropertyOptional({ type: 'string', format: 'date-time', nullable: true })
  updatedAt!: string | null;
}

export class CreditNoteLineItemDto {
  @ApiProperty({ type: 'string' })
  description!: string;

  @ApiProperty({ type: 'number' })
  quantity!: number;

  @ApiProperty({ type: 'number' })
  unitPriceMinor!: number;

  @ApiProperty({ type: 'number' })
  amountMinor!: number;

  @ApiProperty({ type: 'number' })
  taxRatePercent!: number;

  @ApiProperty({ type: 'number' })
  cgstMinor!: number;

  @ApiProperty({ type: 'number' })
  sgstMinor!: number;

  @ApiProperty({ type: 'number' })
  igstMinor!: number;
}

export class CreditNoteSummaryDto {
  @ApiProperty({ type: 'string' })
  id!: string;

  @ApiProperty({ type: 'string' })
  creditNoteNumber!: string;

  @ApiProperty({ type: 'string' })
  invoiceId!: string;

  @ApiPropertyOptional({ type: 'string', nullable: true })
  reason!: string | null;

  @ApiProperty({ type: 'string', example: 'INR' })
  currency!: string;

  @ApiProperty({ type: 'number' })
  subtotalMinor!: number;

  @ApiProperty({ type: 'number' })
  taxAmountMinor!: number;

  @ApiProperty({ type: 'number' })
  cgstMinor!: number;

  @ApiProperty({ type: 'number' })
  sgstMinor!: number;

  @ApiProperty({ type: 'number' })
  igstMinor!: number;

  @ApiProperty({ type: 'number' })
  totalMinor!: number;

  @ApiProperty({ type: 'boolean' })
  isInterState!: boolean;

  @ApiPropertyOptional({ type: 'string', nullable: true })
  financialYear!: string | null;

  @ApiProperty({ type: 'string', format: 'date-time' })
  issuedAt!: string;
}

export class CreditNoteDocumentDto extends CreditNoteSummaryDto {
  @ApiProperty({ type: CreditNoteLineItemDto, isArray: true })
  lineItems!: CreditNoteLineItemDto[];
}

export class CreditNoteListDto {
  @ApiProperty({ type: CreditNoteSummaryDto, isArray: true })
  items!: CreditNoteSummaryDto[];

  @ApiPropertyOptional({ type: 'string', nullable: true })
  nextCursor!: string | null;
}

export class InvoiceIrnDto {
  @ApiProperty({ type: 'string' })
  invoiceId!: string;

  @ApiProperty({ type: 'string', example: 'a3f1…64-char' })
  irn!: string;

  @ApiProperty({ type: 'string' })
  ackNumber!: string;

  @ApiProperty({ type: 'string', format: 'date-time' })
  ackDate!: string;

  @ApiProperty({ type: 'string' })
  signedQrPayload!: string;

  @ApiProperty({ type: 'string', example: 'GENERATED' })
  status!: string;
}
