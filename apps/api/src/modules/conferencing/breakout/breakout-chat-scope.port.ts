import { Injectable } from '@nestjs/common';

/**
 * T019 — the breakout-scoped chat seam (FR-014/US7; owned by 006). Breakout-scoped
 * private messaging is feature 006's chat scoped to the breakout channel. 006's
 * `ChatChannel` is today 1:1 with `MediaSession` (no per-breakout channel column) —
 * wiring real breakout chat needs a 006-owned additive change (a channel scope/
 * kind), which is 006's to make, not 007's (strict build order; do not rewrite
 * 006's models). So 007 defines the port and ships a safe no-op
 * {@link UnavailableBreakoutChatAdapter} (breakout media/membership work without
 * chat — safe degradation, FR-014). Membership-scoped delivery reuses the gateway's
 * existing per-identity-room `chatPrivate` mechanism (the membership set is the
 * scope). When 006 adds breakout-channel scope it REPLACES the binding without
 * reshaping 007. Mirrors 006's UnavailableFileLinkAdapter shape.
 */

export interface BreakoutChatScope {
  /** Whether a breakout chat channel is available for this room (006 reports it). */
  readonly channelAvailable: boolean;
  /** An opaque channel key the frontend renders against; null when unavailable. */
  readonly channelKey: string | null;
}

export interface BreakoutChatScopePort {
  /** Resolve the chat scope for a participant in a breakout room (null roomId = main). */
  scopeFor(meetingId: string, roomId: string): Promise<BreakoutChatScope>;
}

export const BREAKOUT_CHAT_SCOPE_PORT = Symbol('BREAKOUT_CHAT_SCOPE_PORT');

/** Safe default: no breakout chat channel (media/membership work without chat). */
@Injectable()
export class UnavailableBreakoutChatAdapter implements BreakoutChatScopePort {
  async scopeFor(meetingId: string, roomId: string): Promise<BreakoutChatScope> {
    void meetingId;
    void roomId;
    return { channelAvailable: false, channelKey: null };
  }
}
