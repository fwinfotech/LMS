/**
 * Profile / preferences / sessions / locales view models + defensive mappers (slice 210). Same
 * `{ data }`-envelope, never-throw discipline as the other mappers (see mappers.invariant pattern).
 */
export interface NotificationPrefs {
  email: boolean;
  push: boolean;
  inApp: boolean;
}

export interface ProfileView {
  displayName: string;
  avatarUrl: string | null;
  phone: string | null;
  dateOfBirth: string | null;
  locale: string;
  timezone: string;
  notifications: NotificationPrefs;
}

export interface PreferencesView {
  locale: string;
  timezone: string;
  notifications: NotificationPrefs;
}

export interface SessionView {
  id: string;
  device: string | null;
  ip: string | null;
  lastActiveAt: string;
  current: boolean;
}

export interface LocaleOption {
  code: string;
  name: string;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function unwrap(body: unknown): unknown {
  if (isRecord(body) && 'data' in body) return body['data'];
  return body;
}

function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function strOrNull(v: unknown): string | null {
  return typeof v === 'string' ? v : null;
}

function mapNotifications(v: unknown): NotificationPrefs {
  const r = isRecord(v) ? v : {};
  return {
    email: r['email'] === true,
    push: r['push'] === true,
    inApp: r['inApp'] === true,
  };
}

export function mapProfile(body: unknown): ProfileView {
  const d = unwrap(body);
  const r = isRecord(d) ? d : {};
  return {
    displayName: str(r['displayName']),
    avatarUrl: strOrNull(r['avatarUrl']),
    phone: strOrNull(r['phone']),
    dateOfBirth: strOrNull(r['dateOfBirth']),
    locale: str(r['locale'], 'en'),
    timezone: str(r['timezone']),
    notifications: mapNotifications(r['notifications']),
  };
}

export function mapPreferences(body: unknown): PreferencesView {
  const d = unwrap(body);
  const r = isRecord(d) ? d : {};
  return {
    locale: str(r['locale'], 'en'),
    timezone: str(r['timezone']),
    notifications: mapNotifications(r['notifications']),
  };
}

export function mapSessions(body: unknown): SessionView[] {
  const d = unwrap(body);
  if (!Array.isArray(d)) return [];
  return d
    .filter(isRecord)
    .map((r) => ({
      id: str(r['id']),
      device: strOrNull(r['device']),
      ip: strOrNull(r['ip']),
      lastActiveAt: str(r['lastActiveAt']),
      current: r['current'] === true,
    }))
    .filter((s) => s.id.length > 0);
}

export function mapLocales(body: unknown): LocaleOption[] {
  const d = unwrap(body);
  if (!Array.isArray(d)) return [];
  return d
    .filter(isRecord)
    .map((r) => ({ code: str(r['code']), name: str(r['name']) }))
    .filter((l) => l.code.length > 0);
}
