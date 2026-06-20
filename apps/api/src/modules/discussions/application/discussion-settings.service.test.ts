import { describe, expect, it } from 'vitest';

import type { DiscussionSettingsRepository, EffectiveSettings } from '../domain/ports';
import { DiscussionSettingsService } from './discussion-settings.service';

const repo = (row: EffectiveSettings | null): DiscussionSettingsRepository => ({
  findByTenant: async () => row,
});

describe('049 DiscussionSettingsService.effective (D2, fail-safe defaults)', () => {
  it('returns the stored row when present', async () => {
    const svc = new DiscussionSettingsService(
      repo({ maxReplyDepth: 5, dmScope: 'org', editWindowMinutes: 30 }),
    );
    expect(await svc.effective('t')).toEqual({
      maxReplyDepth: 5,
      dmScope: 'org',
      editWindowMinutes: 30,
    });
  });

  it('falls back to documented defaults (3 / share_course / 15) when no row exists', async () => {
    const svc = new DiscussionSettingsService(repo(null));
    expect(await svc.effective('t')).toEqual({
      maxReplyDepth: 3,
      dmScope: 'share_course',
      editWindowMinutes: 15,
    });
  });
});
