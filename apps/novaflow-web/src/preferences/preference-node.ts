import type { GraphNode, NovaFlowClient, Properties } from '@repo/novaflow-api-client';

/**
 * Per-account preference node (FR-029). Theme/locale/onboarding choices persist as attributes on ONE
 * `account_preferences` node per (account, workspace) — an existing-shape graph node written through
 * the existing node-write path. No new route, no schema change.
 *
 * The node carries a stable, account-scoped natural key in its properties so it resolves
 * deterministically (find-or-create) and is idempotent under replay.
 */

export const PREFERENCE_NODE_TYPE = 'account_preferences';

export interface PreferenceValues {
  themeMode?: 'light' | 'dark' | 'system';
  locale?: string;
  onboardingCompleted?: boolean;
  version?: number;
}

/** The natural key marking the singleton preference node for an account. */
export function preferenceKey(accountId: string): string {
  return `prefs:${accountId}`;
}

/** Read the preference values off a node's properties, with safe defaults. */
export function readPreferences(node: GraphNode | null | undefined): PreferenceValues {
  const p = (node?.properties ?? {}) as Record<string, unknown>;
  const values: PreferenceValues = {};
  if (p['themeMode'] === 'light' || p['themeMode'] === 'dark' || p['themeMode'] === 'system') {
    values.themeMode = p['themeMode'];
  }
  if (typeof p['locale'] === 'string') values.locale = p['locale'];
  if (typeof p['onboardingCompleted'] === 'boolean') values.onboardingCompleted = p['onboardingCompleted'];
  if (typeof p['version'] === 'number') values.version = p['version'];
  return values;
}

/**
 * Find the account's preference node in a node list (e.g. the result of querying the preference
 * collection). Returns the first matching, non-deleted node.
 */
export function findPreferenceNode(nodes: readonly GraphNode[], accountId: string): GraphNode | null {
  const key = preferenceKey(accountId);
  return (
    nodes.find(
      (n) =>
        n.type === PREFERENCE_NODE_TYPE &&
        n.deleted === null &&
        (n.properties as Record<string, unknown>)['prefKey'] === key,
    ) ?? null
  );
}

/**
 * Resolve (find-or-create) the preference node for (account, workspace). Idempotent: if a node with
 * the natural key already exists it is reused; otherwise one is created carrying that key.
 */
export async function resolvePreferenceNode(
  client: NovaFlowClient,
  accountId: string,
): Promise<GraphNode> {
  const result = await client.query(PREFERENCE_NODE_TYPE);
  const nodes = result.kind === 'nodes' ? result.nodes : [];
  const existing = findPreferenceNode(nodes, accountId);
  if (existing) return existing;
  return client.createNode({
    type: PREFERENCE_NODE_TYPE,
    properties: { prefKey: preferenceKey(accountId), version: 1 },
  });
}

/**
 * Persist a partial preference change onto the node. LWW on the same attribute → a retried/replayed
 * write produces exactly one effect. Only the changed attributes are written.
 */
export async function writePreferences(
  client: NovaFlowClient,
  nodeId: string,
  patch: PreferenceValues,
): Promise<GraphNode> {
  const properties: Properties = {};
  if (patch.themeMode !== undefined) properties['themeMode'] = patch.themeMode;
  if (patch.locale !== undefined) properties['locale'] = patch.locale;
  if (patch.onboardingCompleted !== undefined) properties['onboardingCompleted'] = patch.onboardingCompleted;
  return client.updateNode(nodeId, properties);
}
