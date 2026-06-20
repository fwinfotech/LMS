import { describe, expect, it } from 'vitest';

import type {
  ConsentGatePort,
  DeliveryAttemptRecord,
  DeliveryAttemptRepositoryPort,
  NotifierPort,
  NotifierSendResult,
  RecipientProfile,
  RecipientProfileRepositoryPort,
  SuppressionRepositoryPort,
  TemplateRendererPort,
} from '../domain/ports';
import { SendOnChannel } from './send-on-channel.use-case';

const baseAttempt = (over: Partial<DeliveryAttemptRecord> = {}): DeliveryAttemptRecord => ({
  id: 'att-1',
  tenantId: 't1',
  recipientId: 'r1',
  notificationId: null,
  sourceEventId: 'event:e1:r1',
  category: 'announcements',
  channel: 'email',
  status: 'queued',
  reason: null,
  address: null,
  providerMessageId: null,
  attempts: 0,
  lastError: null,
  ...over,
});

const profile = (over: Partial<RecipientProfile> = {}): RecipientProfile => ({
  locale: 'en',
  timezone: 'Asia/Kolkata',
  notifyInApp: true,
  notifyEmail: true,
  notifyPush: true,
  email: 'r1@x.io',
  emailVerified: true,
  ...over,
});

interface Captured {
  status?: string;
  reason?: string | null;
  sent: boolean;
}

const harness = (opts: {
  consent: boolean;
  suppressed: boolean;
  profile?: RecipientProfile | null;
  sendResult?: NotifierSendResult;
}) => {
  const captured: Captured = { sent: false };
  const attempts: DeliveryAttemptRepositoryPort = {
    ensure: async () => ({ record: baseAttempt(), created: true }),
    update: async (_id, patch) => {
      if (patch.status !== undefined) captured.status = patch.status;
      if (patch.reason !== undefined) captured.reason = patch.reason;
    },
    claimQueued: async () => [],
    findByProviderMessageId: async () => null,
    findInAppNotificationId: async () => null,
  };
  const suppression: SuppressionRepositoryPort = {
    isSuppressed: async () => opts.suppressed,
    upsert: async () => {},
  };
  const consent: ConsentGatePort = { isContactGranted: async () => opts.consent };
  const profiles: RecipientProfileRepositoryPort = {
    find: async () => (opts.profile === undefined ? profile() : opts.profile),
  };
  const renderer: TemplateRendererPort = {
    render: async () => ({ title: 'T', body: 'B' }),
  };
  const notifier = (channel: 'email' | 'push'): NotifierPort => ({
    channel,
    send: async () => {
      captured.sent = true;
      return opts.sendResult ?? { outcome: 'sent', providerMessageId: 'pm-1' };
    },
  });
  const sender = new SendOnChannel(
    attempts,
    suppression,
    consent,
    profiles,
    renderer,
    notifier('email'),
    notifier('push'),
    5,
  );
  return { sender, captured };
};

describe('033 SendOnChannel (consent + suppression gates)', () => {
  it('absent consent → suppressed(no_consent), nothing leaves the system (INV-4)', async () => {
    const { sender, captured } = harness({ consent: false, suppressed: false });
    await sender.send(baseAttempt(), {}, 'announcement.posted');
    expect(captured.status).toBe('suppressed');
    expect(captured.reason).toBe('no_consent');
    expect(captured.sent).toBe(false);
  });

  it('suppressed address → suppressed(suppressed_address), no send (INV-5)', async () => {
    const { sender, captured } = harness({ consent: true, suppressed: true });
    await sender.send(baseAttempt(), {}, 'announcement.posted');
    expect(captured.status).toBe('suppressed');
    expect(captured.reason).toBe('suppressed_address');
    expect(captured.sent).toBe(false);
  });

  it('consented + not suppressed + verified email → sent', async () => {
    const { sender, captured } = harness({ consent: true, suppressed: false });
    await sender.send(baseAttempt(), {}, 'announcement.posted');
    expect(captured.sent).toBe(true);
    expect(captured.status).toBe('sent');
  });

  it('no verified email → suppressed(no_address), never reaches the notifier', async () => {
    const { sender, captured } = harness({
      consent: true,
      suppressed: false,
      profile: profile({ emailVerified: false }),
    });
    await sender.send(baseAttempt(), {}, 'announcement.posted');
    expect(captured.status).toBe('suppressed');
    expect(captured.reason).toBe('no_address');
    expect(captured.sent).toBe(false);
  });

  it('a transient send error with retries left stays queued (bounded retry)', async () => {
    const { sender, captured } = harness({
      consent: true,
      suppressed: false,
      sendResult: { outcome: 'error', transient: true, message: 'timeout' },
    });
    await sender.send(baseAttempt({ attempts: 0 }), {}, 'announcement.posted');
    expect(captured.status).toBe('queued');
  });

  it('a transient error at the attempt ceiling lands failed (DLQ)', async () => {
    const { sender, captured } = harness({
      consent: true,
      suppressed: false,
      sendResult: { outcome: 'error', transient: true, message: 'timeout' },
    });
    await sender.send(baseAttempt({ attempts: 4 }), {}, 'announcement.posted'); // 4 + 1 = 5 (max)
    expect(captured.status).toBe('failed');
  });
});
