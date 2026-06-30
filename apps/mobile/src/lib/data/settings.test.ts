import { describe, expect, it } from 'vitest';

import { mapLocales, mapPreferences, mapProfile, mapSessions } from './settings';

describe('mapProfile', () => {
  it('maps the profile with notification flags', () => {
    const p = mapProfile({
      data: {
        displayName: 'Ada',
        avatarUrl: null,
        phone: '123',
        dateOfBirth: '1990-01-01',
        locale: 'hi',
        timezone: 'Asia/Kolkata',
        notifications: { email: true, push: false, inApp: true },
      },
    });
    expect(p).toEqual({
      displayName: 'Ada',
      avatarUrl: null,
      phone: '123',
      dateOfBirth: '1990-01-01',
      locale: 'hi',
      timezone: 'Asia/Kolkata',
      notifications: { email: true, push: false, inApp: true },
    });
  });

  it('defaults locale and notification flags', () => {
    const p = mapProfile({ data: { displayName: 'X' } });
    expect(p.locale).toBe('en');
    expect(p.notifications).toEqual({ email: false, push: false, inApp: false });
  });
});

describe('mapPreferences', () => {
  it('maps locale/timezone/notifications', () => {
    expect(
      mapPreferences({ data: { locale: 'en', timezone: 'UTC', notifications: { push: true } } }),
    ).toEqual({
      locale: 'en',
      timezone: 'UTC',
      notifications: { email: false, push: true, inApp: false },
    });
  });
});

describe('mapSessions', () => {
  it('maps sessions and drops rows without an id', () => {
    const sessions = mapSessions({
      data: [
        { id: 's1', device: 'iPhone', ip: '1.2.3.4', lastActiveAt: '2026-01-01', current: true },
        { device: 'no id' },
      ],
    });
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ id: 's1', device: 'iPhone', current: true });
  });
});

describe('mapLocales', () => {
  it('maps code/name and drops entries without a code', () => {
    expect(mapLocales({ data: [{ code: 'en', name: 'English' }, { name: 'no code' }] })).toEqual([
      { code: 'en', name: 'English' },
    ]);
  });

  it('accepts a bare array (locales endpoint returns an array, not an envelope)', () => {
    expect(mapLocales([{ code: 'hi', name: 'हिन्दी' }])).toEqual([{ code: 'hi', name: 'हिन्दी' }]);
  });
});
