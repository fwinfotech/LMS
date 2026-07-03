import { Body, Controller, HttpCode, Param, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { Public } from '../../auth/presentation/public.decorator';
import { ProviderCallbackAdapter } from '../infrastructure/provider-callback/provider-callback.adapter';

/**
 * 033 — public provider deliverability callback (FR-007, Art. XVIII). NOT behind JwtAuthGuard — it
 * authenticates by HMAC signature (verified in the adapter), Zod-validates the body, and is idempotent on
 * the provider event id. A signed bounce/complaint suppresses the address + advances the matching attempt.
 */
@ApiTags('notifications')
@Public()
@Controller({ path: 'notifications/provider-callbacks', version: '1' })
export class ProviderCallbackController {
  constructor(private readonly adapter: ProviderCallbackAdapter) {}

  @Post(':provider')
  @HttpCode(204)
  async receive(@Param('provider') provider: string, @Body() body: unknown) {
    await this.adapter.handle({ provider, tenantId: null, body });
  }
}
