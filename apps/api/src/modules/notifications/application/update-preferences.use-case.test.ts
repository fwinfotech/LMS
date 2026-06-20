import { DomainError } from '@repo/shared-kernel';
import { describe, expect, it } from 'vitest';

import type {
  NotificationPreferenceRepositoryPort,
  PreferenceRecord,
  RecipientProfileRepositoryPort,
} from '../domain/ports';
import { UpdatePreferences } from './update-preferences.use-case';

const repo = (
  rows: PreferenceRecord[] = [],
): {
  port: NotificationPreferenceRepositoryPort;
  upserts: Array<{ category: string; channel: string; enabled: boolean }>;
} => {
  const upserts: Array<{ category: string; channel: string; enabled: boolean }> = [];
  return {
    upserts,
    port: {
      list: async () => rows,
      upsert: async (_t, _r, items) => {
        upserts.push(...items);
      },
    },
  };
};

const profiles: RecipientProfileRepositoryPort = {
  find: async () => ({
    locale: 'en',
    timezone: 'Asia/Kolkata',
    notifyInApp: true,
    notifyEmail: true,
    notifyPush: true,
    email: 'a@x.io',
    emailVerified: true,
  }),
};

const kindOf = (e: unknown): string => (e instanceof DomainError ? e.kind : 'not-domain');

describe('033 UpdatePreferences', () => {
  it('persists an optional-category mute', async () => {
    const { port, upserts } = repo();
    const uc = new UpdatePreferences(port, profiles);
    await uc.update('t', 'r', [{ category: 'badges', channel: 'email', enabled: false }]);
    expect(upserts).toEqual([{ category: 'badges', channel: 'email', enabled: false }]);
  });

  it('rejects a REQUIRED-category mute with a 409 conflict (INV-3)', async () => {
    const { port } = repo();
    const uc = new UpdatePreferences(port, profiles);
    await expect(
      uc.update('t', 'r', [{ category: 'announcements', channel: 'email', enabled: false }]),
    ).rejects.toSatisfy((e) => kindOf(e) === 'conflict');
  });

  it('rejects an unknown category/channel with a 422 validation error', async () => {
    const { port } = repo();
    const uc = new UpdatePreferences(port, profiles);
    await expect(
      uc.update('t', 'r', [{ category: 'nope', channel: 'email', enabled: true }]),
    ).rejects.toSatisfy((e) => kindOf(e) === 'validation_failed');
    await expect(
      uc.update('t', 'r', [{ category: 'badges', channel: 'in_app', enabled: true }]),
    ).rejects.toSatisfy((e) => kindOf(e) === 'validation_failed');
  });

  it('matrix marks required rows enabled+required and reflects an optional mute', async () => {
    const { port } = repo([
      { tenantId: 't', recipientId: 'r', category: 'badges', channel: 'email', enabled: false },
    ]);
    const uc = new UpdatePreferences(port, profiles);
    const { items } = await uc.getMatrix('t', 'r');
    const reqRow = items.find((i) => i.category === 'announcements' && i.channel === 'email');
    expect(reqRow).toMatchObject({ enabled: true, required: true });
    const mutedRow = items.find((i) => i.category === 'badges' && i.channel === 'email');
    expect(mutedRow).toMatchObject({ enabled: false, required: false });
  });
});
