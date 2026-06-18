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

export function runtimeWith(transport: Transport, signedIn = true): Runtime {
  const rt = createRuntime({ baseUrl: 'http://test', transport });
  if (signedIn) rt.sessionStore.getState().signIn({ accountId: 'a', workspaceId: 'ws-1', role: 'org_owner' });
  return rt;
}

export type HttpResponseLike = { status: number; headers: Record<string, string>; body: unknown };

/** Build a transport from a (method, path, body) handler. `path` includes the query string. */
export function routeTransport(handler: (method: string, path: string, body: unknown) => HttpResponseLike): Transport {
  return {
    send(req) {
      const path = req.url.replace(/^https?:\/\/[^/]+/, '');
      const body = req.body ? JSON.parse(req.body) : undefined;
      return Promise.resolve(handler(req.method, path, body));
    },
  };
}

export const data = (status: number, d: unknown): HttpResponseLike => ({ status, headers: {}, body: { data: d, meta: {} } });

export const apiErr = (status: number, code: string, message: string, details?: Record<string, unknown>): HttpResponseLike => ({
  status,
  headers: {},
  body: { error: details ? { code, message, details } : { code, message }, meta: {} },
});

export const tnode = (id: string, properties: Record<string, unknown>, type = 'Task'): GraphNode => ({
  id,
  workspaceId: 'ws-1',
  type,
  properties,
  created: 't',
  updated: 't',
  deleted: null,
});
