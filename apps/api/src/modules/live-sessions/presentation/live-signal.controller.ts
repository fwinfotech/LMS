import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { ValidationFailedError } from '@repo/shared-kernel';
import { z } from 'zod';

import { Public } from '../../auth/presentation/public.decorator';
import { LiveSessionsService } from '../application/live-sessions.service';

/**
 * Zod schema for the UNTRUSTED inbound provider signal (Art. XVIII). The signed body is the canonical
 * JSON of `data` (signer + verifier agree on the exact bytes, mirroring 028's inbound webhook). A foreign
 * or malformed payload is rejected at the boundary before it reaches the application layer.
 */
const signalSchema = z.object({
  externalId: z.string().min(1),
  eventType: z.enum(['participant_joined', 'participant_left', 'recording_ready']),
  timestamp: z.number().int(),
  signature: z.string().min(1),
  data: z.record(z.string(), z.unknown()).default({}),
});

/**
 * 043 — public inbound conferencing-provider signal receiver. NO JwtAuthGuard — the auth IS the HMAC
 * signature over `<timestamp>.<body>` plus the ±300s freshness window (the 028 inbound pattern); the
 * global rate-limit guard still applies. Verified-then-deduped on `(source, externalId)`; a duplicate is
 * an accepted no-op. A forged/stale signature is a 401 (raised by the service); a malformed body a 422.
 */
@ApiTags('live-sessions')
@Public()
@Controller({ path: 'live-sessions/providers', version: '1' })
export class LiveSignalController {
  constructor(private readonly live: LiveSessionsService) {}

  @Post(':source/signals')
  @HttpCode(200)
  async receive(
    @Param('source') source: string,
    @Body() raw: unknown,
  ): Promise<{ accepted: true; duplicate: boolean }> {
    const parsed = signalSchema.safeParse(raw);
    if (!parsed.success) {
      throw new ValidationFailedError('Malformed provider signal payload', [
        { field: 'body', message: 'invalid' },
      ]);
    }
    const dto = parsed.data;
    return this.live.receiveSignal({
      source,
      externalId: dto.externalId,
      eventType: dto.eventType,
      timestamp: dto.timestamp,
      body: JSON.stringify(dto.data),
      signature: dto.signature,
      data: dto.data,
    });
  }
}
