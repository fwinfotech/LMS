import { ApiProperty } from '@nestjs/swagger';

/**
 * T048 — the inbound calendar callback response (feature 019, US5;
 * contracts/inbound.md). The REQUEST body is validated by the SHARED
 * `inboundCalendarEventSchema` Zod schema (T003) — NOT a class-validator DTO (it
 * is an external third-party payload, Article XVII). The `X-Calendar-Signature`
 * header carries the HMAC over the canonical bytes (verified before any logic).
 */
export class InboundAckDto {
  @ApiProperty({
    type: 'string',
    enum: ['applied', 'noop', 'ignored'],
    description:
      'applied = effect applied once; noop = duplicate/stale; ignored = unknown/cross-tenant ref',
  })
  status!: 'applied' | 'noop' | 'ignored';
}
