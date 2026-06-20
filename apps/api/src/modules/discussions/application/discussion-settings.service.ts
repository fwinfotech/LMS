import { Inject, Injectable } from '@nestjs/common';

import { DISCUSSION_SETTINGS_REPOSITORY } from '../discussions.tokens';
import type { DiscussionSettingsRepository, EffectiveSettings } from '../domain/ports';
import {
  DEFAULT_DM_SCOPE,
  DEFAULT_EDIT_WINDOW_MINUTES,
  DEFAULT_MAX_REPLY_DEPTH,
} from '../domain/value-objects';

/**
 * 049 — resolves the effective per-org discussion policy (D2, FR-002/007/010). Absent a stored row it
 * returns the documented fail-safe defaults: depth 3, share-a-course DM scope (fail-closed), 15-minute
 * edit window. Read-only in this slice (admin write is a follow-up).
 */
@Injectable()
export class DiscussionSettingsService {
  constructor(
    @Inject(DISCUSSION_SETTINGS_REPOSITORY)
    private readonly repo: DiscussionSettingsRepository,
  ) {}

  async effective(tenantId: string): Promise<EffectiveSettings> {
    const row = await this.repo.findByTenant(tenantId);
    return (
      row ?? {
        maxReplyDepth: DEFAULT_MAX_REPLY_DEPTH,
        dmScope: DEFAULT_DM_SCOPE,
        editWindowMinutes: DEFAULT_EDIT_WINDOW_MINUTES,
      }
    );
  }
}
