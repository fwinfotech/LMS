import type { Channel } from './channel';
import { isRequiredCategory } from './notification-category';

/**
 * 033 — PreferenceResolver (pure, INV-3/INV-4 enabling logic). Decides whether a notification in a
 * category should be delivered on a channel for a recipient:
 *
 *  - REQUIRED categories are ALWAYS delivered (return true unconditionally) — a stored preference is never
 *    persisted for them and cannot suppress them (INV-3, FR-004).
 *  - in_app is always on (never blocked, INV-2) once the in_app master switch is on.
 *  - OPTIONAL categories on a contact channel are intersected with the per-channel master switch
 *    (UserProfile.notify*) and the stored opt-out (default-on absence).
 *
 * No I/O — the caller supplies the stored pref (or undefined) and the master switch.
 */
export interface MasterSwitches {
  readonly notifyInApp: boolean;
  readonly notifyEmail: boolean;
  readonly notifyPush: boolean;
}

const masterFor = (channel: Channel, m: MasterSwitches): boolean => {
  switch (channel) {
    case 'in_app':
      return m.notifyInApp;
    case 'email':
      return m.notifyEmail;
    case 'push':
      return m.notifyPush;
  }
};

export const resolvePreference = (input: {
  category: string;
  channel: Channel;
  /** The stored optional-category preference for this (category, channel), or undefined = default-on. */
  storedEnabled: boolean | undefined;
  master: MasterSwitches;
}): boolean => {
  const { category, channel, storedEnabled, master } = input;

  // Required categories are always delivered, but still respect the in-app surface existing / channel
  // master switch for the contact channels. To guarantee "always delivered on >=1 channel" (FR-004),
  // in_app for a required category ignores the master switch so a learner can never silence a service msg.
  if (isRequiredCategory(category)) {
    if (channel === 'in_app') return true;
    // contact channels for required categories still respect the per-channel master switch (a learner may
    // have turned email off entirely) — in_app above already guarantees delivery on >=1 channel.
    return masterFor(channel, master);
  }

  // Optional category: master switch must be on AND the stored opt-out must not have muted it.
  if (!masterFor(channel, master)) return false;
  return storedEnabled ?? true;
};
