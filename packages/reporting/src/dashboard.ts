/**
 * The framework-agnostic dashboard domain model (049 FR-001/FR-003/FR-005, T004). A Dashboard is a
 * graph node (`type='dashboard'`); each Widget is an outbound edge (`dashboard_widget` →
 * Saved-View node, or `dashboard_analytic` → an analytic descriptor) carrying its grid layout in the
 * edge properties. This module holds ONLY pure types + constructors/transforms over them — no infra,
 * no `pg`, no React. The sync-server projects nodes/edges into these shapes; web + mobile render them.
 */

/** The widget kinds v1 supports (FR-006). A `saved-view` and `board` both render a view-block result;
 * `forecast`/`cycle-time`/`cpm` render a backend analytic (048 + the 049 CPM/board extension). */
export const WIDGET_KINDS = ['saved-view', 'forecast', 'cycle-time', 'cpm', 'board'] as const;
export type WidgetKind = (typeof WIDGET_KINDS)[number];

/** True when `value` is one of the supported widget kinds (boundary validation, FR-025). */
export function isWidgetKind(value: unknown): value is WidgetKind {
  return typeof value === 'string' && (WIDGET_KINDS as readonly string[]).includes(value);
}

/** A widget's placement on the fixed-column grid canvas (FR-005). */
export interface WidgetLayout {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * A placed reference on the dashboard canvas (FR-003). It NEVER stores its own query — `sourceRef`
 * is the id of a Saved-View node (for `saved-view`/`board`) or the name of a backend analytic (for
 * `forecast`/`cycle-time`/`cpm`). `displayOptions` are render-only knobs (e.g. column subset).
 */
export interface Widget {
  id: string;
  kind: WidgetKind;
  layout: WidgetLayout;
  /** Saved-View node id, or the analytic descriptor name. */
  sourceRef: string;
  /** Ordering within the dashboard's widget list (lower first). */
  order: number;
  displayOptions?: Record<string, unknown>;
}

/**
 * A composable dashboard canvas. The ordered `widgets[]` + per-widget `layout` reproduce the canvas
 * exactly on reload (SC-001). `defaultSelection` is the OPTIONAL persisted default filter — the live
 * cross-widget selection is transient session state, never stored here (FR-008 assumption).
 */
export interface Dashboard {
  id: string;
  workspaceId: string;
  createdBy: string | null;
  title: string;
  widgets: Widget[];
  defaultSelection?: string[];
}

const DEFAULT_W = 4;
const DEFAULT_H = 3;

/** A safe default layout for a freshly-added widget when the caller supplies none. */
export function defaultLayout(): WidgetLayout {
  return { x: 0, y: 0, w: DEFAULT_W, h: DEFAULT_H };
}

/** Construct a Dashboard with a stable, normalized widget order (constructor, T004). */
export function makeDashboard(input: {
  id: string;
  workspaceId: string;
  createdBy?: string | null;
  title: string;
  widgets?: Widget[];
  defaultSelection?: string[];
}): Dashboard {
  return {
    id: input.id,
    workspaceId: input.workspaceId,
    createdBy: input.createdBy ?? null,
    title: input.title,
    widgets: normalizeOrder(input.widgets ?? []),
    ...(input.defaultSelection ? { defaultSelection: [...input.defaultSelection] } : {}),
  };
}

/** Re-number widget `order` to a dense 0..n-1 sequence in current array order (deterministic). */
export function normalizeOrder(widgets: readonly Widget[]): Widget[] {
  return [...widgets]
    .sort((a, b) => a.order - b.order)
    .map((w, i) => ({ ...w, order: i }));
}

/** Add a widget to a dashboard, returning a NEW dashboard (immutable transform). */
export function addWidget(dashboard: Dashboard, widget: Widget): Dashboard {
  return { ...dashboard, widgets: normalizeOrder([...dashboard.widgets, widget]) };
}

/** Remove a widget by id, returning a NEW dashboard. The referenced source is untouched (FR-002). */
export function removeWidget(dashboard: Dashboard, widgetId: string): Dashboard {
  return {
    ...dashboard,
    widgets: normalizeOrder(dashboard.widgets.filter((w) => w.id !== widgetId)),
  };
}

/** Replace a widget's layout, returning a NEW dashboard (FR-005). No-op if the widget is absent. */
export function moveWidget(dashboard: Dashboard, widgetId: string, layout: WidgetLayout): Dashboard {
  return {
    ...dashboard,
    widgets: dashboard.widgets.map((w) => (w.id === widgetId ? { ...w, layout: { ...layout } } : w)),
  };
}

/** Reorder a dashboard's widgets to the given id sequence; unknown ids are ignored, missing kept. */
export function reorderWidgets(dashboard: Dashboard, idOrder: readonly string[]): Dashboard {
  const byId = new Map(dashboard.widgets.map((w) => [w.id, w]));
  const ordered: Widget[] = [];
  for (const id of idOrder) {
    const w = byId.get(id);
    if (w) {
      ordered.push(w);
      byId.delete(id);
    }
  }
  // Any widgets not named in idOrder keep their relative order at the tail.
  for (const w of dashboard.widgets) if (byId.has(w.id)) ordered.push(w);
  // Re-number in the NEW array sequence (not the old order field), then normalize.
  return { ...dashboard, widgets: normalizeOrder(ordered.map((w, i) => ({ ...w, order: i }))) };
}

/**
 * Clone a dashboard into an INDEPENDENT copy (FR-021). Produces a NEW dashboard id and NEW widget
 * ids (so the clone shares no graph identity with the original), copies the title + layout + sources,
 * and assigns ownership to `clonedBy`. The original is never mutated. `newId`/`newWidgetId` are
 * injected so the caller (server route) controls id minting deterministically/idempotently.
 */
export function cloneDashboard(
  dashboard: Dashboard,
  opts: { newId: string; newWidgetId: (original: Widget, index: number) => string; clonedBy: string; title?: string },
): Dashboard {
  return {
    id: opts.newId,
    workspaceId: dashboard.workspaceId,
    createdBy: opts.clonedBy,
    title: opts.title ?? `${dashboard.title} (copy)`,
    widgets: normalizeOrder(
      dashboard.widgets.map((w, i) => ({
        ...w,
        id: opts.newWidgetId(w, i),
        layout: { ...w.layout },
        ...(w.displayOptions ? { displayOptions: { ...w.displayOptions } } : {}),
      })),
    ),
    ...(dashboard.defaultSelection ? { defaultSelection: [...dashboard.defaultSelection] } : {}),
  };
}
