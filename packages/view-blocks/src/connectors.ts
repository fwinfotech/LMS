/**
 * 060 T070 — connectors read-model (US5). Projects connector status/last-sync/item-counts/declared
 * egress/quarantine into a display row. Pure (web + mobile share it).
 */
export interface ConnectorInput {
  id: string;
  provider: string;
  status: string;
  lastSync: string | null;
  itemCount: number;
  declaredEgress: string[];
}

export interface ConnectorRow {
  id: string;
  provider: string;
  status: string;
  lastSync: string | null;
  itemCount: number;
  declaredEgress: string[];
  healthy: boolean;
  quarantined: boolean;
  errored: boolean;
}

export function buildConnectorRows(connectors: ConnectorInput[]): ConnectorRow[] {
  return connectors.map((c) => ({
    id: c.id,
    provider: c.provider,
    status: c.status,
    lastSync: c.lastSync,
    itemCount: c.itemCount,
    declaredEgress: c.declaredEgress,
    healthy: c.status === 'active',
    quarantined: c.status === 'quarantined',
    errored: c.status === 'error',
  }));
}
