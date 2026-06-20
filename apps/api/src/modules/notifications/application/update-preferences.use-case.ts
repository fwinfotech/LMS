import { Inject, Injectable } from '@nestjs/common';
import { ValidationFailedError } from '@repo/shared-kernel';

import { CONTACT_CHANNELS, isContactChannel } from '../domain/channel';
import { RequiredCategoryNotMutableError } from '../domain/errors';
import {
  ALL_CATEGORIES,
  isKnownCategory,
  isRequiredCategory,
  OPTIONAL_CATEGORIES,
} from '../domain/notification-category';
import type {
  NotificationPreferenceRepositoryPort,
  RecipientProfile,
  RecipientProfileRepositoryPort,
} from '../domain/ports';
import {
  NOTIFICATION_PREFERENCE_REPOSITORY,
  RECIPIENT_PROFILE_REPOSITORY,
} from '../notifications.tokens';

export interface PreferenceMatrixRow {
  readonly category: string;
  readonly channel: string;
  readonly enabled: boolean;
  readonly required: boolean;
}

export interface PreferenceUpdate {
  readonly category: string;
  readonly channel: string;
  readonly enabled: boolean;
}

/**
 * 033 — UpdatePreferences. `getMatrix` builds the read model (required + optional × contact channels,
 * intersected with the per-channel master switch). `update` upserts the named OPTIONAL pairs; a mutation
 * of a REQUIRED category is rejected with 409 (INV-3), an unknown category/channel with 422.
 */
@Injectable()
export class UpdatePreferences {
  constructor(
    @Inject(NOTIFICATION_PREFERENCE_REPOSITORY)
    private readonly repo: NotificationPreferenceRepositoryPort,
    @Inject(RECIPIENT_PROFILE_REPOSITORY)
    private readonly profiles: RecipientProfileRepositoryPort,
  ) {}

  async getMatrix(
    tenantId: string,
    recipientId: string,
  ): Promise<{ items: PreferenceMatrixRow[] }> {
    const stored = new Map<string, boolean>();
    for (const r of await this.repo.list(tenantId, recipientId)) {
      stored.set(`${r.category}:${r.channel}`, r.enabled);
    }
    const profile = await this.profiles.find(tenantId, recipientId);
    const master = (channel: string): boolean => masterFor(channel, profile);

    const items: PreferenceMatrixRow[] = [];
    for (const category of ALL_CATEGORIES) {
      const required = isRequiredCategory(category);
      for (const channel of CONTACT_CHANNELS) {
        const enabled = required
          ? true
          : (stored.get(`${category}:${channel}`) ?? true) && master(channel);
        items.push({ category, channel, enabled, required });
      }
    }
    return { items };
  }

  async update(
    tenantId: string,
    recipientId: string,
    updates: ReadonlyArray<PreferenceUpdate>,
  ): Promise<void> {
    for (const u of updates) {
      if (!isKnownCategory(u.category)) {
        throw new ValidationFailedError('Unknown notification category', [
          { field: 'category', message: 'unknown_category' },
        ]);
      }
      if (!isContactChannel(u.channel)) {
        throw new ValidationFailedError('Unknown or non-mutable channel', [
          { field: 'channel', message: 'unknown_channel' },
        ]);
      }
      if (isRequiredCategory(u.category)) {
        throw new RequiredCategoryNotMutableError(u.category);
      }
    }
    await this.repo.upsert(
      tenantId,
      recipientId,
      updates.map((u) => ({ category: u.category, channel: u.channel, enabled: u.enabled })),
    );
  }

  /** Exposed for tests/clarity: the optional, mutable category set. */
  static readonly mutableCategories = OPTIONAL_CATEGORIES;
}

const masterFor = (channel: string, profile: RecipientProfile | null): boolean => {
  if (profile === null) return true;
  if (channel === 'email') return profile.notifyEmail;
  if (channel === 'push') return profile.notifyPush;
  return profile.notifyInApp;
};
