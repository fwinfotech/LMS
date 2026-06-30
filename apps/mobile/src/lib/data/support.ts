/**
 * Support tickets view models + defensive mappers (slice 215). List is `{ items }`-wrapped; detail is
 * `{ ticket, replies }`. Same never-throw envelope discipline as the other mappers.
 */
export interface TicketSummary {
  id: string;
  subject: string;
  status: string;
  category: string;
  openedAt: string;
}

export interface TicketReply {
  id: string;
  authorRole: string;
  body: string;
  createdAt: string;
}

export interface TicketDetail {
  ticket: TicketSummary;
  replies: TicketReply[];
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function unwrap(body: unknown): unknown {
  if (isRecord(body) && 'data' in body) return body['data'];
  return body;
}
function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}
function arrayFrom(d: unknown, ...keys: string[]): unknown[] {
  if (Array.isArray(d)) return d;
  if (isRecord(d)) for (const k of keys) if (Array.isArray(d[k])) return d[k] as unknown[];
  return [];
}

function toTicket(r: Record<string, unknown>): TicketSummary {
  return {
    id: str(r['id']),
    subject: str(r['subject']),
    status: str(r['status']),
    category: str(r['category']),
    openedAt: str(r['openedAt']),
  };
}

export function mapTickets(body: unknown): TicketSummary[] {
  return arrayFrom(unwrap(body), 'items', 'tickets')
    .filter(isRecord)
    .map(toTicket)
    .filter((t) => t.id.length > 0);
}

export function mapTicketDetail(body: unknown): TicketDetail | null {
  const d = unwrap(body);
  if (!isRecord(d)) return null;
  const ticketRaw = isRecord(d['ticket']) ? d['ticket'] : d;
  const ticket = toTicket(ticketRaw);
  if (ticket.id.length === 0) return null;
  const replies = arrayFrom(d['replies'], 'items')
    .filter(isRecord)
    .map((r) => ({
      id: str(r['id']),
      authorRole: str(r['authorRole']),
      body: str(r['body']),
      createdAt: str(r['createdAt']),
    }))
    .filter((r) => r.id.length > 0);
  return { ticket, replies };
}
