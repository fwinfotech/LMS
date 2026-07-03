import { describe, expect, it } from 'vitest';

import { mapTicketDetail, mapTickets } from './support';

describe('mapTickets', () => {
  it('maps the {items} list, dropping rows without an id', () => {
    const tickets = mapTickets({
      data: {
        items: [
          { id: 't1', subject: 'Help', status: 'open', category: 'tech', openedAt: 'x' },
          { subject: 'no id' },
        ],
      },
    });
    expect(tickets).toHaveLength(1);
    expect(tickets[0]).toMatchObject({ id: 't1', status: 'open' });
  });
});

describe('mapTicketDetail', () => {
  it('maps { ticket, replies }', () => {
    const detail = mapTicketDetail({
      data: {
        ticket: { id: 't1', subject: 'Help', status: 'open' },
        replies: [{ id: 'r1', authorRole: 'staff', body: 'hi', createdAt: 'x' }],
      },
    });
    expect(detail?.ticket.id).toBe('t1');
    expect(detail?.replies).toHaveLength(1);
    expect(detail?.replies[0]?.authorRole).toBe('staff');
  });

  it('returns null without a ticket id', () => {
    expect(mapTicketDetail({ data: { replies: [] } })).toBeNull();
  });
});
