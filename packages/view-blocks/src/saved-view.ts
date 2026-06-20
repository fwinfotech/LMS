import type { Collection } from './filter-model';
import { isCollection } from './filter-model';

/**
 * Saved-view (de)serialization (045 US2, FR-013/FR-014/FR-017/FR-030). A Saved View is a `View` node;
 * its scalar properties carry the collection, the NovaQL query text, and the render clause. This module
 * is the single round-trippable mapping between a `View` node's `properties` and a usable `SavedView`,
 * shared by web + mobile. Kept free of `@novaflow/novaql` (which pulls `pg`) so it stays browser-safe;
 * the RenderClause shape is mirrored here and MUST match `novaql/src/ast.ts` RenderClause.
 */

/** Mirror of novaql RenderClause (kept local to avoid a pg-pulling import; see file header). */
export interface RenderClause {
  renderer: string;
  options: Record<string, string>;
}

/** The recognised v1 renderers; an unknown renderer falls back to `table` on read (FR-017). */
export const KNOWN_RENDERERS = ['kanban', 'table', 'timeline', 'calendar'] as const;
export type Renderer = (typeof KNOWN_RENDERERS)[number];

export function isKnownRenderer(renderer: string): renderer is Renderer {
  return (KNOWN_RENDERERS as readonly string[]).includes(renderer);
}

/** A Saved View in usable form (the deserialized projection of a `View` node). */
export interface SavedView {
  /** The node id once persisted; absent for an unsaved draft. */
  id?: string;
  name: string;
  collection: Collection;
  /** The NovaQL query text (collection + filters + sort + limit), the source of truth on reopen. */
  query: string;
  render: RenderClause;
}

/** Serialize a RenderClause to a stable, string-only object (sorted keys → byte-stable). */
export function serializeRender(render: RenderClause): RenderClause {
  const options: Record<string, string> = {};
  for (const key of Object.keys(render.options).sort()) options[key] = String(render.options[key]);
  return { renderer: render.renderer, options };
}

/**
 * Parse a stored render value back to a RenderClause. Tolerant (FR-017): a missing/malformed value or
 * an unknown renderer yields `{ renderer: 'table', options }` so a saved view always opens. Returns
 * `unknownRenderer` so the caller may surface a non-blocking notice.
 */
export function parseRender(raw: unknown): { render: RenderClause; unknownRenderer: boolean } {
  if (raw == null || typeof raw !== 'object') return { render: { renderer: 'table', options: {} }, unknownRenderer: false };
  const obj = raw as { renderer?: unknown; options?: unknown };
  const requested = typeof obj.renderer === 'string' && obj.renderer.length > 0 ? obj.renderer : 'table';
  const options: Record<string, string> = {};
  if (obj.options && typeof obj.options === 'object') {
    for (const [k, v] of Object.entries(obj.options as Record<string, unknown>)) {
      if (v != null) options[k] = String(v);
    }
  }
  const unknownRenderer = !isKnownRenderer(requested);
  return { render: { renderer: unknownRenderer ? 'table' : requested, options }, unknownRenderer };
}

/** The `View` node properties a Saved View serializes into (the wire/persist shape). */
export interface ViewNodeProperties {
  name: string;
  collection: string;
  query: string;
  render: RenderClause;
}

/** Serialize a SavedView to `View` node properties for persistence (FR-013). */
export function serializeSavedView(view: Omit<SavedView, 'id'>): ViewNodeProperties {
  return {
    name: view.name,
    collection: view.collection,
    query: view.query,
    render: serializeRender(view.render),
  };
}

/**
 * Deserialize a `View` node (id + properties) back to a SavedView (FR-014). An unknown stored collection
 * is preserved as-is on the SavedView but the caller may treat it as invalid; an unknown renderer falls
 * back to `table` per parseRender. Returns the unknown-renderer flag for a non-blocking notice.
 */
export function deserializeSavedView(node: {
  id: string;
  properties: Record<string, unknown>;
}): { view: SavedView; unknownRenderer: boolean } {
  const props = node.properties ?? {};
  const collectionRaw = typeof props['collection'] === 'string' ? (props['collection'] as string) : 'tasks';
  const collection: Collection = isCollection(collectionRaw) ? collectionRaw : 'tasks';
  const { render, unknownRenderer } = parseRender(props['render']);
  return {
    view: {
      id: node.id,
      name: typeof props['name'] === 'string' ? (props['name'] as string) : '(untitled view)',
      collection,
      query: typeof props['query'] === 'string' ? (props['query'] as string) : `${collection}()`,
      render,
    },
    unknownRenderer,
  };
}
