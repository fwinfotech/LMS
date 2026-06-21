import { ApiProperty } from '@nestjs/swagger';
import { IsObject } from 'class-validator';

import { NOTIFICATION_CHANNELS } from './notification-log.dto.js';

/**
 * Feature 025 — the per-org channel-policy admin DTOs. `channelsByKind` maps a notification
 * kind → the ordered channels to fan it across; an absent kind ⇒ the EMAIL-only safe default.
 * Channel values are validated against NOTIFICATION_CHANNELS. Explicit @ApiProperty `type:`.
 */

const CHANNEL_VALUES = [...NOTIFICATION_CHANNELS];

/** PUT body — set the whole policy map (idempotent upsert). */
export class UpdateChannelPolicyDto {
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'array', items: { type: 'string', enum: CHANNEL_VALUES } },
    description:
      'Map of NotificationKind → ordered channels (e.g. {"MEETING_REMINDER":["EMAIL","SMS"]}). Absent kind ⇒ EMAIL-only.',
    example: { MEETING_REMINDER: ['EMAIL', 'SMS'] },
  })
  // A free-form map (dynamic kind keys) — @IsObject only; the service validates every kind key
  // + channel value against the NotificationKind / NotificationChannel enums (else 422). A
  // @ValidateNested here would trip forbidNonWhitelisted on the dynamic keys.
  @IsObject()
  channelsByKind!: Record<string, string[]>;
}

/** The resolved policy for an org (the stored map + the EMAIL-only default note). */
export class ChannelPolicyDto {
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'array', items: { type: 'string', enum: CHANNEL_VALUES } },
    description: 'The stored kind → channels map. An absent kind resolves to EMAIL-only.',
    example: { MEETING_REMINDER: ['EMAIL', 'SMS'] },
  })
  channelsByKind!: Record<string, string[]>;

  @ApiProperty({
    type: 'string',
    isArray: true,
    enum: CHANNEL_VALUES,
    description: 'The safe default channels for any kind not listed in the map.',
  })
  defaultChannels!: string[];
}
