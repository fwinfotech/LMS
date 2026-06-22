import { ApiProperty } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';

/** The notification kinds (mirrors the Prisma NotificationKind enum). */
export const NOTIFICATION_KINDS = [
  'MEETING_REMINDER',
  'MEETING_CANCELLED',
  'MEETING_RESCHEDULED',
  'SOMEONE_WAITING',
  'RECORDING_STARTED',
  'NO_SHOW_FOLLOW_UP',
  'FEEDBACK_REQUEST',
  'CERTIFICATE_READY',
  'BILLING_TRIAL_CONVERTED',
  'BILLING_TRIAL_LAPSED',
  'BILLING_PAYMENT_FAILED',
  'BILLING_PAYMENT_RECEIPT',
  'BILLING_SUBSCRIPTION_CANCELLED',
] as const;
export type NotificationKindValue = (typeof NOTIFICATION_KINDS)[number];

/** The PUT body for one (kind, state, locale) template override. */
export class UpdateNotificationTemplateDto {
  @ApiProperty({ type: 'string', minLength: 1, maxLength: 200 })
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  subject!: string;

  @ApiProperty({ type: 'string', minLength: 1, maxLength: 4000 })
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  body!: string;
}

/** One resolved template (org override or built-in default). */
export class NotificationTemplateDto {
  @ApiProperty({ type: 'string', enum: NOTIFICATION_KINDS })
  kind!: NotificationKindValue;

  @ApiProperty({ type: 'string', example: 'DEFAULT' })
  state!: string;

  @ApiProperty({ type: 'string', enum: ['en', 'hi'] })
  locale!: string;

  @ApiProperty({ type: 'string' })
  subject!: string;

  @ApiProperty({ type: 'string' })
  body!: string;

  @ApiProperty({ type: 'string', enum: ['ORG', 'DEFAULT'] })
  source!: 'ORG' | 'DEFAULT';
}

/** The template list (org overrides + built-in where absent). */
export class NotificationTemplateListDto {
  @ApiProperty({ type: NotificationTemplateDto, isArray: true })
  items!: NotificationTemplateDto[];
}
