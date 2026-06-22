import { type ConnectorContext, ConnectorCredentialError, type ConnectorDefinition, type SyncOutput } from '../definition';

/**
 * 060 T068 — first-party Calendar connector. Calendar events become typed `CalendarEvent` nodes.
 * Declared egress is exactly `www.googleapis.com` (the ceiling — FR-031/SC-010).
 */
interface CalEvent {
  id: string;
  summary: string;
  start?: { dateTime?: string };
  end?: { dateTime?: string };
}

export function calendarConnector(calendarId: string): ConnectorDefinition {
  return {
    provider: 'calendar',
    declaredEgress: ['www.googleapis.com'],
    async sync(ctx: ConnectorContext): Promise<SyncOutput> {
      const res = await ctx.fetchExternal(
        `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(calendarId)}/events`,
        { headers: { authorization: `Bearer ${ctx.credential}` } },
      );
      if (res.status === 401) throw new ConnectorCredentialError('Calendar credential expired or revoked');
      const body = JSON.parse(res.body) as { items?: CalEvent[] };
      const nodes = (body.items ?? []).map((e) => ({
        externalId: `calendar:${calendarId}:${e.id}`,
        type: 'CalendarEvent',
        properties: { summary: e.summary, start: e.start?.dateTime ?? null, end: e.end?.dateTime ?? null },
      }));
      return { nodes, edges: [] };
    },
  };
}
