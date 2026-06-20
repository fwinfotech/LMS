import { Inject, Injectable } from '@nestjs/common';

import type { NotificationPreferenceRepositoryPort } from '../domain/ports';
import { NOTIFICATION_PREFERENCE_REPOSITORY } from '../notifications.tokens';

/** Loads a recipient's stored OPTIONAL-category preferences into a `category:channel → enabled` map. */
@Injectable()
export class PreferenceLookup {
  constructor(
    @Inject(NOTIFICATION_PREFERENCE_REPOSITORY)
    private readonly repo: NotificationPreferenceRepositoryPort,
  ) {}

  async matrix(tenantId: string, recipientId: string): Promise<Map<string, boolean>> {
    const rows = await this.repo.list(tenantId, recipientId);
    const map = new Map<string, boolean>();
    for (const r of rows) map.set(`${r.category}:${r.channel}`, r.enabled);
    return map;
  }
}
