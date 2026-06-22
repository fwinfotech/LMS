import { Controller, Get } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';

import { Public } from '../common/decorators/public.decorator';
import { DevOutboxAdapter } from './dev-outbox.adapter';
import type { MessagingMessage } from './messaging.port';

/**
 * Feature 025 — dev-only outbox inspector (`GET /dev/outbox`), the DevMailboxController
 * analogue. Registered by MessagingModule ONLY when NODE_ENV=development; excluded from the
 * OpenAPI contract — it is tooling, not API surface. NOTE: it returns the captured messages
 * (dev tooling only) — never mounted in production.
 */
@ApiExcludeController()
@Controller('conferencing/dev/outbox')
export class DevOutboxController {
  constructor(private readonly outbox: DevOutboxAdapter) {}

  @Public()
  @Get()
  list(): { items: readonly MessagingMessage[] } {
    return { items: this.outbox.messages };
  }
}
