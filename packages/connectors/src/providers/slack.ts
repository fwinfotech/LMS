import { type ConnectorContext, ConnectorCredentialError, type ConnectorDefinition, type SyncOutput } from '../definition';

/**
 * 060 T067 — first-party Slack connector. Channel messages become typed `SlackMessage` nodes.
 * Declared egress is exactly `slack.com` (the ceiling — FR-031/SC-010).
 */
interface SlackMessage {
  ts: string;
  text: string;
  user: string;
  channel: string;
}

export function slackConnector(channel: string): ConnectorDefinition {
  return {
    provider: 'slack',
    declaredEgress: ['slack.com'],
    async sync(ctx: ConnectorContext): Promise<SyncOutput> {
      const res = await ctx.fetchExternal(`https://slack.com/api/conversations.history?channel=${channel}`, {
        headers: { authorization: `Bearer ${ctx.credential}` },
      });
      if (res.status === 401) throw new ConnectorCredentialError('Slack credential expired or revoked');
      const body = JSON.parse(res.body) as { ok: boolean; messages?: SlackMessage[]; error?: string };
      if (!body.ok && (body.error === 'invalid_auth' || body.error === 'token_revoked')) {
        throw new ConnectorCredentialError(`Slack: ${body.error}`);
      }
      const nodes = (body.messages ?? []).map((m) => ({
        externalId: `slack:${channel}:${m.ts}`,
        type: 'SlackMessage',
        properties: { text: m.text, author: m.user, channel },
      }));
      return { nodes, edges: [] };
    },
  };
}
