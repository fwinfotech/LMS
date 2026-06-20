import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

import type { PriceMode, SellerStatus } from '../gst.defaults';

// 15-char GSTIN: 2 state digits, 10-char PAN, entity digit, 'Z', checksum.
const GSTIN_REGEX = /^\d{2}[A-Z]{5}\d{4}[A-Z]{1}[A-Z\d]{1}Z[A-Z\d]{1}$/;
const STATE_CODE_REGEX = /^\d{2}$/;

export class SetSellerProfileDto {
  @IsIn(['registered', 'exempt', 'unregistered']) status!: SellerStatus;
  @IsOptional() @Matches(GSTIN_REGEX, { message: 'invalid GSTIN' }) gstin?: string;
  @IsOptional()
  @Matches(STATE_CODE_REGEX, { message: 'invalid state code' })
  registeredStateCode?: string;
  @IsString() @MinLength(1) @MaxLength(200) legalName!: string;
  // Must keep the series FY-bounded and sequence-bearing, or two financial years' seq-1
  // would render an identical human-readable number (038 review: silent invoice drop).
  @IsOptional()
  @IsString()
  @MaxLength(64)
  @Matches(/\{FY\}/, { message: 'numberTemplate must contain the {FY} token (FY-bounded series)' })
  @Matches(/\{N+\}/, { message: 'numberTemplate must contain a {NNN...} sequence token' })
  numberTemplate?: string;
  @IsOptional() @IsString() @MaxLength(16) invoicePrefix?: string;
  @IsOptional() @IsString() @MaxLength(16) creditNotePrefix?: string;
  @IsOptional() @IsString() @MaxLength(16) billOfSupplyPrefix?: string;
}

export class SetProductTaxRuleDto {
  @IsOptional() @IsInt() @Min(0) @Max(1_000_000) ratePpm?: number;
  @IsOptional() @IsString() @MinLength(1) @MaxLength(16) hsnSac?: string;
  @IsOptional() @IsIn(['inclusive', 'exclusive']) priceMode?: PriceMode;
}

export class SetBuyerDetailsDto {
  @IsOptional() @Matches(GSTIN_REGEX, { message: 'invalid GSTIN' }) buyerGstin?: string;
  @IsOptional()
  @Matches(STATE_CODE_REGEX, { message: 'invalid state code' })
  placeOfSupplyStateCode?: string;
}
