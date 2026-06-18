import type { GraphNode, Transport } from '@novaflow/api-client';

import { createRuntime, type Runtime } from './lib/runtime';

/** A transport that answers POST /v1/query with a fixed node list; 404s anything else. */
export function nodesTransport(nodes: GraphNode[]): Transport {
  return {
    send(req) {
      if (req.url.endsWith('/v1/query')) {
        return Promise.resolve({ status: 200, headers: {}, body: { data: { kind: 'nodes', query: {}, nodes }, meta: {} } });
      }
      return Promise.resolve({ status: 404, headers: {}, body: { error: { code: 'NOT_FOUND', message: 'no route' }, meta: {} } });
    },
  };
}

/** A runtime wired to a fake transport, optionally pre-signed-in. */
export function testRuntime(nodes: GraphNode[] = [], signedIn = true): Runtime {
  const rt = createRuntime({ baseUrl: 'http://test', transport: nodesTransport(nodes) });
  if (signedIn) rt.sessionStore.getState().signIn({ accountId: 'a', workspaceId: 'ws-1', role: 'org_owner' });
  return rt;
}

export const tnode = (id: string, properties: Record<string, unknown>, type = 'Task'): GraphNode => ({
  id,
  workspaceId: 'ws-1',
  type,
  properties,
  created: 't',
  updated: 't',
  deleted: null,
});
