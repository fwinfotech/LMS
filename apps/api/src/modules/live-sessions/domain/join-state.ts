import { computeJoinWindow, type JoinWindowConfig } from './join-window';
import type { SessionState } from './session-state';

/**
 * 043 — JoinState, the pure computed access state of a session at an instant (FR-005). Precedence:
 *
 *   cancelled     — the session's state is `cancelled`
 *   not_ready     — provisioning is not `ready` / there is no joinUrl yet (provider create pending)
 *   not_yet_open  — now < opensAt
 *   open          — opensAt ≤ now ≤ closesAt
 *   closed        — now > closesAt
 *
 * The join coordinate is surfaced ONLY when `open` (INV-2). Never reads a clock — `now` is injected.
 */
export const JOIN_STATES = ['cancelled', 'not_ready', 'not_yet_open', 'open', 'closed'] as const;
export type JoinState = (typeof JOIN_STATES)[number];

export interface JoinStateInput {
  readonly state: SessionState;
  readonly provisioning: string;
  readonly joinUrl: string | null;
  readonly startAt: Date;
  readonly expectedDurationMinutes: number;
}

export const joinState = (
  input: JoinStateInput,
  config: JoinWindowConfig,
  now: Date,
): JoinState => {
  if (input.state === 'cancelled') return 'cancelled';
  if (input.provisioning !== 'ready' || input.joinUrl === null) return 'not_ready';
  const window = computeJoinWindow(input.startAt, input.expectedDurationMinutes, config);
  if (now.getTime() < window.opensAt.getTime()) return 'not_yet_open';
  if (now.getTime() > window.closesAt.getTime()) return 'closed';
  return 'open';
};

/** The instant the window opens — surfaced in the not-yet-open hint (FR-005). */
export const opensAtOf = (input: JoinStateInput, config: JoinWindowConfig): Date =>
  computeJoinWindow(input.startAt, input.expectedDurationMinutes, config).opensAt;
