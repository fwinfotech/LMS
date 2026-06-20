/**
 * 033 — Channel value object. A means of reaching a recipient — in-app, email, or device push — each
 * delivered and tracked independently. In-app is always on and never blocked; email/push are contact
 * channels (consent-gated, suppressible). The per-channel master switch reuses
 * UserProfile.notify{InApp,Email,Push}.
 */

export const CHANNELS = ['in_app', 'email', 'push'] as const;
export type Channel = (typeof CHANNELS)[number];

/** Contact channels = email/push (consent-gated + suppressible, not in_app). */
export const CONTACT_CHANNELS = ['email', 'push'] as const;
export type ContactChannel = (typeof CONTACT_CHANNELS)[number];

const CHANNEL_SET: ReadonlySet<string> = new Set(CHANNELS);
const CONTACT_SET: ReadonlySet<string> = new Set(CONTACT_CHANNELS);

export const isChannel = (value: string): value is Channel => CHANNEL_SET.has(value);
export const isContactChannel = (value: string): value is ContactChannel => CONTACT_SET.has(value);
