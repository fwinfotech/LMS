export type Channel = 'in_app' | 'email' | 'push';

export type Importance = 'low' | 'normal' | 'high' | 'urgent';

export interface NotificationEvent {
  id: string;
  importance: Importance;
  channel: Channel;
  at: string;
}

export interface QuietHours {
  startHour: number;
  endHour: number;
}

export interface UserRules {
  digest?: { atHour: number } | null;
  quietHours?: QuietHours | null;
  urgentBypass?: boolean;
}

export interface Decision {
  action: 'deliver' | 'batch' | 'defer';
  channel: Channel;
  at: string;
  reasons: string[];
}

/**
 * True when `date`'s UTC hour falls inside the quiet window.
 * Handles wrap-around windows (e.g. {startHour:22,endHour:7} covers 22,23,0..6).
 * The end hour is exclusive: for {22,7}, hour 7 is NOT inside.
 */
export function isWithinQuietHours(date: Date, q: QuietHours): boolean {
  const hour = date.getUTCHours();
  if (q.startHour === q.endHour) {
    // Degenerate window: covers nothing.
    return false;
  }
  if (q.startHour < q.endHour) {
    // Same-day window, e.g. {1,5} covers 1..4.
    return hour >= q.startHour && hour < q.endHour;
  }
  // Wrap-around window, e.g. {22,7} covers 22,23,0..6.
  return hour >= q.startHour || hour < q.endHour;
}

/**
 * Next UTC instant at HH:00:00 strictly after `from`.
 * If `from` is before today's HH:00, that's today; otherwise tomorrow.
 */
export function nextOccurrenceOfHour(from: Date, hour: number): Date {
  const year = from.getUTCFullYear();
  const month = from.getUTCMonth();
  const day = from.getUTCDate();
  const candidate = new Date(Date.UTC(year, month, day, hour, 0, 0, 0));
  if (candidate.getTime() > from.getTime()) {
    return candidate;
  }
  return new Date(Date.UTC(year, month, day + 1, hour, 0, 0, 0));
}

/**
 * Next UTC instant at q.endHour:00 at or after `from` that ends the quiet window.
 * If `from`'s hour is already at/past the end hour for today's occurrence and
 * still before it in time, today's end is used; otherwise the next day's.
 */
export function quietHoursEnd(from: Date, q: QuietHours): Date {
  const year = from.getUTCFullYear();
  const month = from.getUTCMonth();
  const day = from.getUTCDate();
  const candidate = new Date(Date.UTC(year, month, day, q.endHour, 0, 0, 0));
  if (candidate.getTime() >= from.getTime()) {
    return candidate;
  }
  return new Date(Date.UTC(year, month, day + 1, q.endHour, 0, 0, 0));
}

/**
 * Deterministic, explainable routing decision for a single notification event.
 * Identical inputs always yield a deeply-equal Decision. All times are UTC.
 */
export function decide(event: NotificationEvent, rules: UserRules, now: Date): Decision {
  const t = new Date(event.at);
  const reasons: string[] = [];

  if (event.importance === 'urgent' && rules.urgentBypass !== false) {
    reasons.push('urgent: bypass');
    return {
      action: 'deliver',
      channel: event.channel,
      at: now.toISOString(),
      reasons,
    };
  }

  if (
    rules.quietHours &&
    isWithinQuietHours(t, rules.quietHours) &&
    event.importance !== 'urgent'
  ) {
    reasons.push('quiet hours: deferred to window end');
    return {
      action: 'defer',
      channel: event.channel,
      at: quietHoursEnd(t, rules.quietHours).toISOString(),
      reasons,
    };
  }

  if (rules.digest && (event.importance === 'low' || event.importance === 'normal')) {
    const atHour = rules.digest.atHour;
    reasons.push(`digest: batched to ${atHour}h`);
    return {
      action: 'batch',
      channel: event.channel,
      at: nextOccurrenceOfHour(t, atHour).toISOString(),
      reasons,
    };
  }

  reasons.push('delivered immediately');
  return {
    action: 'deliver',
    channel: event.channel,
    at: t.toISOString(),
    reasons,
  };
}
