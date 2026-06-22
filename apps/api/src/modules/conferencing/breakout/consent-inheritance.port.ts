import { Injectable } from '@nestjs/common';

/**
 * T021 — the consent-inheritance seam (FR-019/FR-020/US8; owned by 012). A breakout
 * INHERITS the parent room's consent requirement and stores NO consent of its own.
 * The breakout reads this to surface the inherited consent requirement (read-
 * through, never captured here). The default {@link NoConsentInheritanceAdapter}
 * reports `consentRequired:false` — the safe NON-WEAKENING default (no extra gate;
 * 012 owns capture/versioning/gating). When 012 lands it REPLACES the binding
 * without reshaping the model; the breakout simply carries the parent requirement
 * down.
 *
 * NOTE: the SHARING posture is read directly from 005's ScreenSharePermissionMode on
 * the parent ScreenShareState (read for display only) and needs no new port (a
 * 004/005 model this feature can read via the raw client) — see breakout-policy.reader.ts.
 */

export interface ConsentInheritanceState {
  /** Whether the parent room requires consent (inherited into every breakout). */
  readonly consentRequired: boolean;
}

export interface ConsentInheritancePort {
  consentStateFor(meetingId: string): Promise<ConsentInheritanceState>;
}

export const CONSENT_INHERITANCE_PORT = Symbol('CONSENT_INHERITANCE_PORT');

/** Safe non-weakening default: no extra consent gate (012 owns capture/versioning). */
@Injectable()
export class NoConsentInheritanceAdapter implements ConsentInheritancePort {
  async consentStateFor(meetingId: string): Promise<ConsentInheritanceState> {
    void meetingId;
    return { consentRequired: false };
  }
}
