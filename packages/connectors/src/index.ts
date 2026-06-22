export {
  type ConnectorContext,
  ConnectorCredentialError,
  type ConnectorDefinition,
  type MappedEdge,
  type MappedNode,
  type SyncOutput,
} from './definition';
export { calendarConnector } from './providers/calendar';
export { githubConnector } from './providers/github';
export { slackConnector } from './providers/slack';
export { SyncEngine, type SyncEngineDeps, type SyncResult } from './sync-engine';

/** Build a first-party connector definition by provider + config (used by the connector routes). */
import { calendarConnector } from './providers/calendar';
import { githubConnector } from './providers/github';
import { slackConnector } from './providers/slack';

export function buildConnectorDefinition(provider: string, config: Record<string, unknown>) {
  switch (provider) {
    case 'github':
      return githubConnector(String(config['repo'] ?? ''));
    case 'slack':
      return slackConnector(String(config['channel'] ?? ''));
    case 'calendar':
      return calendarConnector(String(config['calendarId'] ?? ''));
    default:
      return null;
  }
}

export const CONNECTOR_PROVIDERS = ['github', 'slack', 'calendar'] as const;
export type ConnectorProvider = (typeof CONNECTOR_PROVIDERS)[number];
