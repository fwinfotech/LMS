import { Inject, Injectable } from '@nestjs/common';
import { formatDateTime, formatNumber, resolveLocale } from '@repo/i18n';

import type { Channel } from '../domain/channel';
import type {
  NotificationTemplateRepositoryPort,
  RecipientProfile,
  RenderedNotification,
  TemplateRendererPort,
} from '../domain/ports';
import { NOTIFICATION_TEMPLATE_REPOSITORY } from '../notifications.tokens';

/**
 * 033 — TemplateRenderer (Art. XV). Resolves the localized (category, channel) template in the recipient's
 * locale + timezone (with a `tenant_id = NULL` platform-default fallback), then interpolates `{var}`
 * placeholders. Date-like vars are rendered via `@repo/i18n.formatDateTime` in the recipient timezone and
 * numbers via `formatNumber`; UTC instants are stored, localized on read. A missing template falls back to
 * a deterministic built-in copy so a notification is never lost for want of a row.
 */
@Injectable()
export class TemplateRenderer implements TemplateRendererPort {
  constructor(
    @Inject(NOTIFICATION_TEMPLATE_REPOSITORY)
    private readonly templates: NotificationTemplateRepositoryPort,
  ) {}

  async render(input: {
    tenantId: string;
    category: string;
    channel: Channel;
    type: string;
    vars: Readonly<Record<string, unknown>>;
    profile: RecipientProfile;
  }): Promise<RenderedNotification> {
    const locale = resolveLocale({ profile: input.profile.locale });
    const timezone = input.profile.timezone;

    const tpl = await this.templates.resolve(input.tenantId, input.category, locale, input.channel);
    const titlePattern = tpl?.titlePattern ?? defaultTitle(input.type);
    const bodyPattern = tpl?.bodyPattern ?? defaultBody(input.type);

    const interpolate = (pattern: string): string =>
      pattern.replace(/\{(\w+)\}/g, (_m, key: string) =>
        renderVar(input.vars[key], { locale, timezone }),
      );

    return { title: interpolate(titlePattern), body: interpolate(bodyPattern) };
  }
}

const renderVar = (value: unknown, opts: { locale: string; timezone: string }): string => {
  const dt = (d: Date): string =>
    formatDateTime(d, { timeZone: opts.timezone, locale: opts.locale });
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return formatNumber(value, opts.locale);
  if (value instanceof Date) return dt(value);
  if (typeof value === 'string') {
    // Render ISO-8601 instants in the recipient timezone; pass other strings through verbatim.
    const asDate = ISO_INSTANT.test(value) ? new Date(value) : null;
    if (asDate !== null && !Number.isNaN(asDate.getTime())) return dt(asDate);
    return value;
  }
  return String(value);
};

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** Deterministic built-in fallbacks keyed by notification type (used when no template row exists). */
const defaultTitle = (type: string): string => {
  switch (type) {
    case 'enrollment.enrolled':
      return 'You have been enrolled';
    case 'grade.available':
      return 'A grade is available';
    case 'certificate.issued':
      return 'Your certificate is ready';
    case 'badge.awarded':
      return 'You earned a badge';
    case 'announcement.posted':
      return '{title}';
    case 'deadline.approaching':
      return 'A deadline is approaching';
    default:
      return 'Notification';
  }
};

const defaultBody = (type: string): string => {
  switch (type) {
    case 'enrollment.enrolled':
      return 'You now have access to a new course.';
    case 'grade.available':
      return 'Your grade is now available to view.';
    case 'certificate.issued':
      return 'A certificate has been issued for your completed course.';
    case 'badge.awarded':
      return 'You earned the {badge} badge. Keep it up!';
    case 'announcement.posted':
      return '{body}';
    case 'deadline.approaching':
      return 'An assessment is due at {dueAt}.';
    default:
      return '';
  }
};
