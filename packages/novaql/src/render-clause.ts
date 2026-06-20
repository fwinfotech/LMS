import type { RenderClause } from './ast';

/**
 * Stable JSON serialization of the AST {@link RenderClause} for persistence on a `View` node (045
 * FR-013/FR-017). The `RenderClause` is parsed by the grammar (`render: kanban(columns: status)`) but
 * had no consumer until saved views; this is the round-trippable form stored as a node property — NOT
 * a grammar change. Kept in `novaql` so web + mobile share one (de)serializer (FR-030).
 */
export interface RenderClauseSerialized {
  renderer: string;
  options: Record<string, string>;
}

/** The recognised v1 renderers (045 assumption). Anything else falls back to `table` on read. */
export const KNOWN_RENDERERS = ['kanban', 'table', 'timeline', 'calendar'] as const;
export type KnownRenderer = (typeof KNOWN_RENDERERS)[number];

export function isKnownRenderer(renderer: string): renderer is KnownRenderer {
  return (KNOWN_RENDERERS as readonly string[]).includes(renderer);
}

/** Serialize a RenderClause to a plain, stable object (string options only, deterministic). */
export function serializeRenderClause(render: RenderClause): RenderClauseSerialized {
  const options: Record<string, string> = {};
  // Sort keys so the serialized form is byte-stable regardless of insertion order.
  for (const key of Object.keys(render.options).sort()) {
    options[key] = String(render.options[key]);
  }
  return { renderer: render.renderer, options };
}

/**
 * Parse a serialized RenderClause back to a RenderClause. Tolerant by design (FR-017): a malformed or
 * absent value yields the `table` fallback with empty options rather than throwing, so a saved view can
 * always open even if a renderer name drifts. The caller decides whether to surface a non-blocking
 * notice when the stored renderer was unknown.
 */
export function parseRenderClause(raw: unknown): RenderClause {
  if (raw == null || typeof raw !== 'object') return { renderer: 'table', options: {} };
  const obj = raw as { renderer?: unknown; options?: unknown };
  const renderer = typeof obj.renderer === 'string' && obj.renderer.length > 0 ? obj.renderer : 'table';
  const options: Record<string, string> = {};
  if (obj.options && typeof obj.options === 'object') {
    for (const [k, v] of Object.entries(obj.options as Record<string, unknown>)) {
      if (v != null) options[k] = String(v);
    }
  }
  return { renderer, options };
}
