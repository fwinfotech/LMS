import { describe, expect, it } from 'vitest';

import type {
  NotificationTemplateRepositoryPort,
  RecipientProfile,
  TemplateRecord,
} from '../domain/ports';
import { TemplateRenderer } from './template-renderer';

const profile = (over: Partial<RecipientProfile> = {}): RecipientProfile => ({
  locale: 'en',
  timezone: 'Asia/Kolkata',
  notifyInApp: true,
  notifyEmail: true,
  notifyPush: true,
  email: 'a@x.io',
  emailVerified: true,
  ...over,
});

const repoWith = (tpl: TemplateRecord | null): NotificationTemplateRepositoryPort => ({
  resolve: async () => tpl,
});

describe('033 TemplateRenderer (locale/timezone, ICU placeholders)', () => {
  it('interpolates {placeholders} from a resolved template', async () => {
    const r = new TemplateRenderer(
      repoWith({
        category: 'badges',
        locale: 'en',
        channel: 'in_app',
        titlePattern: 'You earned {badge}!',
        bodyPattern: 'Nice work on {badge}.',
      }),
    );
    const out = await r.render({
      tenantId: 't',
      category: 'badges',
      channel: 'in_app',
      type: 'badge.awarded',
      vars: { badge: 'Streak' },
      profile: profile(),
    });
    expect(out.title).toBe('You earned Streak!');
    expect(out.body).toBe('Nice work on Streak.');
  });

  it('renders an ISO instant placeholder in the recipient timezone', async () => {
    const r = new TemplateRenderer(
      repoWith({
        category: 'enrollment_deadlines',
        locale: 'en',
        channel: 'in_app',
        titlePattern: 'Due soon',
        bodyPattern: 'Due at {dueAt}.',
      }),
    );
    // 12:00 UTC → 17:30 IST (Asia/Kolkata is UTC+5:30); the IST render must differ from the raw UTC string.
    const out = await r.render({
      tenantId: 't',
      category: 'enrollment_deadlines',
      channel: 'in_app',
      type: 'deadline.approaching',
      vars: { dueAt: '2026-06-20T12:00:00.000Z' },
      profile: profile({ timezone: 'Asia/Kolkata' }),
    });
    expect(out.body).toMatch(/5:30/); // 17:30 rendered as "5:30 pm" in en-IN medium/short
    expect(out.body).not.toContain('2026-06-20T12:00');
  });

  it('falls back to a built-in copy when no template row exists', async () => {
    const r = new TemplateRenderer(repoWith(null));
    const out = await r.render({
      tenantId: 't',
      category: 'certificates_grades',
      channel: 'email',
      type: 'certificate.issued',
      vars: {},
      profile: profile(),
    });
    expect(out.title).toBe('Your certificate is ready');
    expect(out.body.length).toBeGreaterThan(0);
  });
});
