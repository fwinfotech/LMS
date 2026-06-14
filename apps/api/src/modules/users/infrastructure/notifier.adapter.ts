import { Injectable, Logger } from '@nestjs/common';

import type { NotifierPort } from '../domain/ports';

/**
 * Placeholder notifier until 021 ships. Logs that an invitation was issued (never the token) — the raw
 * acceptance token is returned to the admin in the API response as the dev/test delivery fallback.
 */
@Injectable()
export class NoopNotifier implements NotifierPort {
  private readonly logger = new Logger(NoopNotifier.name);

  async sendInvitation(input: { tenantId: string; email: string; role: string }): Promise<void> {
    this.logger.log(
      `invitation issued for ${input.email} (${input.role}) — delivery deferred to 021`,
    );
  }
}
