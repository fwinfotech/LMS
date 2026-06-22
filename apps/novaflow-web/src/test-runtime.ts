import { computeAnalytics, parseAnalyticsRequest } from '@repo/analytics';
import type { GraphNode, Transport } from '@repo/novaflow-api-client';

import { createRuntime, type Runtime } from './lib/runtime';

/**
 * A transport that answers POST /v1/query with a fixed node list and POST /v1/analytics/summary by
 * running the SAME shared `computeAnalytics` projection over those nodes — so analytics-backed web
 * components render exactly what the server would (048, single-source-of-math). 404s anything else.
 */
export function nodesTransport(nodes: GraphNode[], wipLimits: Record<string, number> = {}): Transport {
  return {
    send(req) {
      if (req.url.endsWith('/v1/query')) {
        return Promise.resolve({ status: 200, headers: {}, body: { data: { kind: 'nodes', query: {}, nodes }, meta: {} } });
      }
      if (req.url.endsWith('/v1/analytics/summary')) {
        const body = req.body ? (JSON.parse(req.body) as unknown) : {};
        const summary = computeAnalytics(nodes, parseAnalyticsRequest(body));
        return Promise.resolve({ status: 200, headers: {}, body: { data: summary, meta: {} } });
      }
      // 054: serve the workspace WIP-limit config so My Day's WIP derivation has its limits.
      if (req.url.endsWith('/v1/wip-limits')) {
        return Promise.resolve({ status: 200, headers: {}, body: { data: { wipLimits }, meta: {} } });
      }
      return Promise.resolve({ status: 404, headers: {}, body: { error: { code: 'NOT_FOUND', message: 'no route' }, meta: {} } });
    },
  };
}

/** A runtime wired to a fake transport, optionally pre-signed-in. */
export function testRuntime(nodes: GraphNode[] = [], signedIn = true, wipLimits: Record<string, number> = {}): Runtime {
  const rt = createRuntime({ baseUrl: 'http://test', transport: nodesTransport(nodes, wipLimits) });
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
  createdBy: null,
  created: 't',
  updated: 't',
  deleted: null,
});
