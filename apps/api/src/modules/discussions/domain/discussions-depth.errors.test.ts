import { describe, expect, it } from 'vitest';

import {
  DmNotPermittedError,
  EditWindowClosedError,
  InvalidModerationTransitionError,
  ReportAlreadyResolvedError,
} from './errors';

describe('049 typed errors (Art. X) — stable kind + code', () => {
  it('EditWindowClosedError → 409 (invalid_state_transition)', () => {
    const e = new EditWindowClosedError();
    expect(e.kind).toBe('invalid_state_transition');
    expect(e.code).toBe('EDIT_WINDOW_CLOSED');
  });

  it('DmNotPermittedError → 403 (forbidden)', () => {
    const e = new DmNotPermittedError();
    expect(e.kind).toBe('forbidden');
    expect(e.code).toBe('DM_NOT_PERMITTED');
  });

  it('InvalidModerationTransitionError → 409', () => {
    const e = new InvalidModerationTransitionError();
    expect(e.kind).toBe('invalid_state_transition');
    expect(e.code).toBe('INVALID_MODERATION_TRANSITION');
  });

  it('ReportAlreadyResolvedError → 409', () => {
    const e = new ReportAlreadyResolvedError();
    expect(e.kind).toBe('invalid_state_transition');
    expect(e.code).toBe('REPORT_ALREADY_RESOLVED');
  });
});
