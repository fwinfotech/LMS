import { describe, expect, it } from 'vitest';

import {
  ArticleNotFoundError,
  ArticleNotPublishableError,
  ChecklistNotCompleteError,
  InvalidTicketTransitionError,
  SupportStaffForbiddenError,
  TicketForbiddenError,
  TicketNotFoundError,
} from './errors';

describe('support domain errors carry machine-readable codes + correct kind', () => {
  it('TicketForbiddenError → forbidden / TICKET_FORBIDDEN', () => {
    const e = new TicketForbiddenError();
    expect(e.kind).toBe('forbidden');
    expect(e.code).toBe('TICKET_FORBIDDEN');
  });

  it('SupportStaffForbiddenError → forbidden / SUPPORT_STAFF_FORBIDDEN', () => {
    const e = new SupportStaffForbiddenError();
    expect(e.kind).toBe('forbidden');
    expect(e.code).toBe('SUPPORT_STAFF_FORBIDDEN');
  });

  it('ArticleNotFoundError → not_found / ARTICLE_NOT_FOUND', () => {
    const e = new ArticleNotFoundError();
    expect(e.kind).toBe('not_found');
    expect(e.code).toBe('ARTICLE_NOT_FOUND');
  });

  it('TicketNotFoundError → not_found / TICKET_NOT_FOUND', () => {
    const e = new TicketNotFoundError();
    expect(e.kind).toBe('not_found');
    expect(e.code).toBe('TICKET_NOT_FOUND');
  });

  it('ArticleNotPublishableError → conflict / ARTICLE_NOT_PUBLISHABLE', () => {
    const e = new ArticleNotPublishableError();
    expect(e.kind).toBe('conflict');
    expect(e.code).toBe('ARTICLE_NOT_PUBLISHABLE');
  });

  it('InvalidTicketTransitionError → conflict / INVALID_TICKET_TRANSITION with from/to', () => {
    const e = new InvalidTicketTransitionError('closed', 'open');
    expect(e.kind).toBe('conflict');
    expect(e.code).toBe('INVALID_TICKET_TRANSITION');
    expect(e.from).toBe('closed');
    expect(e.to).toBe('open');
  });

  it('ChecklistNotCompleteError → conflict / CHECKLIST_NOT_COMPLETE', () => {
    const e = new ChecklistNotCompleteError();
    expect(e.kind).toBe('conflict');
    expect(e.code).toBe('CHECKLIST_NOT_COMPLETE');
  });
});
