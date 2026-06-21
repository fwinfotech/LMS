import { Injectable, Logger } from '@nestjs/common';

import type { ConnectorPort, ConnectorPushTarget } from './connector.port.js';

export { CONNECTOR_PORT } from './connector.port.js';

/**
 * T045 — the safe-default stub adapter behind CONNECTOR_PORT (FR-022). Records
 * intent (a debug log, no secret) and performs NO live CRM/file-storage call.
 * Live behavior is a later slice behind the unchanged ConnectorPort (V2,
 * recorded in plan Deferred dependencies). No HTTP surface is required for the
 * stub tonight — the model (`Connector`) + this port establish the seam.
 */
@Injectable()
export class NoopConnectorAdapter implements ConnectorPort {
  private readonly logger = new Logger(NoopConnectorAdapter.name);

  async push(target: ConnectorPushTarget): Promise<void> {
    this.logger.debug(
      `connector push (no-op): connector=${target.connectorId} resource=${target.resourceId}`,
    );
  }

  async remove(target: ConnectorPushTarget): Promise<void> {
    this.logger.debug(
      `connector remove (no-op): connector=${target.connectorId} resource=${target.resourceId}`,
    );
  }
}
