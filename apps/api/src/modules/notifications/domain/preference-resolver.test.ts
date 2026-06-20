import { describe, expect, it } from 'vitest';

import { resolvePreference } from './preference-resolver';

const allOn = { notifyInApp: true, notifyEmail: true, notifyPush: true };

describe('033 PreferenceResolver (pure, required-vs-optional)', () => {
  it('required category is ALWAYS delivered in-app (ignores the in_app master switch) — INV-3', () => {
    expect(
      resolvePreference({
        category: 'certificates_grades',
        channel: 'in_app',
        storedEnabled: false,
        master: { notifyInApp: false, notifyEmail: false, notifyPush: false },
      }),
    ).toBe(true);
  });

  it('required category on a contact channel respects only the per-channel master switch', () => {
    expect(
      resolvePreference({
        category: 'announcements',
        channel: 'email',
        storedEnabled: undefined,
        master: allOn,
      }),
    ).toBe(true);
    expect(
      resolvePreference({
        category: 'announcements',
        channel: 'email',
        storedEnabled: undefined,
        master: { ...allOn, notifyEmail: false },
      }),
    ).toBe(false);
  });

  it('optional category defaults ON when no preference is stored and the master switch is on', () => {
    expect(
      resolvePreference({
        category: 'badges',
        channel: 'email',
        storedEnabled: undefined,
        master: allOn,
      }),
    ).toBe(true);
  });

  it('optional category muted (storedEnabled=false) suppresses delivery on that channel', () => {
    expect(
      resolvePreference({
        category: 'badges',
        channel: 'email',
        storedEnabled: false,
        master: allOn,
      }),
    ).toBe(false);
  });

  it('master switch off suppresses an optional category even when the stored preference is enabled', () => {
    expect(
      resolvePreference({
        category: 'badges',
        channel: 'push',
        storedEnabled: true,
        master: { ...allOn, notifyPush: false },
      }),
    ).toBe(false);
  });
});
