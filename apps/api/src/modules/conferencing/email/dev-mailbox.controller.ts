import { Controller, Get } from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';

import { Public } from '../common/decorators/public.decorator';
import { DevMailboxAdapter } from './dev-mailbox.adapter';
import type { EmailMessage } from './email.port';

/**
 * T019 — dev-only mailbox inspector (`GET /dev/mailbox`). Registered by
 * EmailModule ONLY when NODE_ENV=development (quickstart.md); excluded from
 * the OpenAPI contract — it is tooling, not API surface.
 */
@ApiExcludeController()
@Controller('conferencing/dev/mailbox')
export class DevMailboxController {
  constructor(private readonly mailbox: DevMailboxAdapter) {}

  @Public()
  @Get()
  list(): { items: readonly EmailMessage[] } {
    return { items: this.mailbox.messages };
  }
}
