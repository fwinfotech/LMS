/**
 * Feature 034 — the PURE, server-authoritative fee resolver (FR-006). Given a booking's slot
 * time, the page's fee configuration, the action the admin takes (no-show vs cancel), and the
 * current time, it decides which fee (if any) the client owes. NO I/O, NO clock read inside —
 * `now` is injected so it is deterministically unit-testable.
 *
 * Rules:
 *   - A NO-SHOW always charges noShowFeeMinor (when > 0); a no-show is, by definition, past the
 *     slot time, so no window applies.
 *   - A late CANCEL charges lateCancelFeeMinor (when > 0) ONLY when it lands INSIDE the
 *     late-cancel window — i.e. now >= slotStartsAt - lateCancelWindowMinutes. A cancel OUTSIDE
 *     that window (comfortably ahead of the slot) is free.
 *   - A zero configured fee (or a non-chargeable outcome) yields kind 'NONE', amountMinor 0.
 */

export type BookingFeeAction = 'NO_SHOW' | 'CANCEL';

export type BookingFeeKind = 'NO_SHOW_FEE' | 'LATE_CANCEL_FEE' | 'NONE';

export interface BookingFeeDecision {
  kind: BookingFeeKind;
  amountMinor: number;
}

export interface BookingFeeInputs {
  action: BookingFeeAction;
  slotStartsAt: Date;
  now: Date;
  noShowFeeMinor: number;
  lateCancelFeeMinor: number;
  lateCancelWindowMinutes: number;
}

const NO_FEE: BookingFeeDecision = { kind: 'NONE', amountMinor: 0 };

/** Decide the fee a client owes for a no-show / late-cancel. Pure (FR-006). */
export function resolveBookingFee(input: BookingFeeInputs): BookingFeeDecision {
  if (input.action === 'NO_SHOW') {
    if (input.noShowFeeMinor > 0) {
      return { kind: 'NO_SHOW_FEE', amountMinor: input.noShowFeeMinor };
    }
    return NO_FEE;
  }

  // action === 'CANCEL': charge only INSIDE the late-cancel window.
  const windowOpensAt = new Date(
    input.slotStartsAt.getTime() - input.lateCancelWindowMinutes * 60_000,
  );
  const insideWindow = input.now.getTime() >= windowOpensAt.getTime();
  if (insideWindow && input.lateCancelFeeMinor > 0) {
    return { kind: 'LATE_CANCEL_FEE', amountMinor: input.lateCancelFeeMinor };
  }
  return NO_FEE;
}
