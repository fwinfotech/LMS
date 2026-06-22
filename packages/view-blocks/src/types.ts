/**
 * Minimal node shape the view blocks consume. `@repo/novaflow-api-client`'s `GraphNode` is structurally
 * assignable to this, so the web app passes graph nodes straight in — but view-blocks stays a pure,
 * dependency-free package (no api-client, no DOM): just data → view-model transforms.
 */
export interface ViewNode {
  id: string;
  type: string;
  properties: Record<string, unknown>;
}

/** Read a property as a display string; missing/null → undefined (so callers can bucket "unassigned"). */
export function readString(node: ViewNode, field: string): string | undefined {
  if (field === 'id') return node.id;
  if (field === 'type') return node.type;
  const v = node.properties[field];
  if (v === undefined || v === null) return undefined;
  return typeof v === 'string' ? v : String(v);
}

/** Read a property as a comparable value for sorting (number, string, or undefined). */
export function readComparable(node: ViewNode, field: string): number | string | undefined {
  if (field === 'id') return node.id;
  if (field === 'type') return node.type;
  const v = node.properties[field];
  if (v === undefined || v === null) return undefined;
  if (typeof v === 'number' || typeof v === 'string') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  return String(v);
}

/** Parse an ISO string or epoch-ms number to epoch ms; undefined when unparseable. */
export function parseDate(v: string | number): number | undefined {
  const ms = typeof v === 'number' ? v : Date.parse(v);
  return Number.isNaN(ms) ? undefined : ms;
}

/** Read a property as an epoch-ms timestamp, or undefined when absent/unparseable. */
export function readDate(node: ViewNode, field: string): number | undefined {
  const v = node.properties[field];
  if (typeof v !== 'string' && typeof v !== 'number') return undefined;
  return parseDate(v);
}
