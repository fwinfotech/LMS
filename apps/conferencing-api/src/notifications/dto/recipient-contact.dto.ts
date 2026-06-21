import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, IsUUID, Matches, ValidateIf } from 'class-validator';

import { E164_PATTERN } from '../recipient-contact.identity.js';

/**
 * Feature 025 — the recipient-contact (mobile + opt-in) admin DTOs. The raw E.164 numbers
 * are @Matches(E.164)-validated; explicit @ApiProperty `type:` (tsx/esbuild emit NO decorator
 * metadata). Responses MASK the number (never the raw phone in a response/log).
 */

/** PUT body — capture/update a subject's mobile contact + per-channel opt-in (idempotent). */
export class UpsertRecipientContactDto {
  @ApiProperty({
    type: 'string',
    format: 'uuid',
    required: false,
    nullable: true,
    description: 'The account subject (exactly one of accountId / guestIdentityId).',
  })
  @IsOptional()
  @ValidateIf((o: UpsertRecipientContactDto) => o.accountId !== undefined && o.accountId !== null)
  @IsUUID()
  accountId?: string;

  @ApiProperty({
    type: 'string',
    format: 'uuid',
    required: false,
    nullable: true,
    description: 'The guest subject (exactly one of accountId / guestIdentityId).',
  })
  @IsOptional()
  @ValidateIf(
    (o: UpsertRecipientContactDto) => o.guestIdentityId !== undefined && o.guestIdentityId !== null,
  )
  @IsUUID()
  guestIdentityId?: string;

  @ApiProperty({
    type: 'string',
    required: false,
    nullable: true,
    description:
      'The SMS destination in E.164 (e.g. +919876543210). Route-only; masked in responses.',
  })
  @IsOptional()
  @ValidateIf((o: UpsertRecipientContactDto) => o.phoneE164 !== undefined && o.phoneE164 !== null)
  @IsString()
  @Matches(E164_PATTERN, { message: 'phoneE164 must be E.164 (e.g. +919876543210)' })
  phoneE164?: string;

  @ApiProperty({
    type: 'string',
    required: false,
    nullable: true,
    description: 'The WhatsApp destination in E.164. Route-only; masked in responses.',
  })
  @IsOptional()
  @ValidateIf(
    (o: UpsertRecipientContactDto) => o.whatsappE164 !== undefined && o.whatsappE164 !== null,
  )
  @IsString()
  @Matches(E164_PATTERN, { message: 'whatsappE164 must be E.164 (e.g. +919876543210)' })
  whatsappE164?: string;

  @ApiProperty({ type: 'boolean', default: false, description: 'Consent to receive SMS.' })
  @IsBoolean()
  optInSms!: boolean;

  @ApiProperty({ type: 'boolean', default: false, description: 'Consent to receive WhatsApp.' })
  @IsBoolean()
  optInWhatsapp!: boolean;
}

/** One contact, MASKED (the raw number is NEVER returned). */
export class RecipientContactDto {
  @ApiProperty({ type: 'string', format: 'uuid' })
  id!: string;

  @ApiProperty({ type: 'string', nullable: true })
  accountId!: string | null;

  @ApiProperty({ type: 'string', nullable: true })
  guestIdentityId!: string | null;

  @ApiProperty({
    type: 'string',
    description: 'The stable subject identity key (account:<id>|guest:<id>).',
  })
  resolvedIdentityKey!: string;

  @ApiProperty({
    type: 'string',
    nullable: true,
    description: 'Masked SMS number (never the raw phone).',
  })
  phoneMasked!: string | null;

  @ApiProperty({ type: 'string', nullable: true, description: 'Masked WhatsApp number.' })
  whatsappMasked!: string | null;

  @ApiProperty({ type: 'boolean' })
  optInSms!: boolean;

  @ApiProperty({ type: 'boolean' })
  optInWhatsapp!: boolean;

  @ApiProperty({ type: 'string', format: 'date-time', nullable: true })
  erasedAt!: string | null;

  @ApiProperty({ type: 'string', format: 'date-time' })
  updatedAt!: string;
}

/** The list of an org's recipient contacts (all masked). */
export class RecipientContactListDto {
  @ApiProperty({ type: RecipientContactDto, isArray: true })
  items!: RecipientContactDto[];
}
