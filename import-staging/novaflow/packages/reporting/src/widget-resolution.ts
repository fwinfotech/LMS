/**
 * Widget resolution (049 T014, FR-003/FR-024). Maps a {@link Widget} to its data source — a Saved-View
 * node reference (for `saved-view`/`board`) or a backend analytic descriptor (for
 * `forecast`/`cycle-time`/`cpm`). Pure + framework-agnostic: it decides WHAT a widget points at and
 * surfaces a graceful `source-unavailable` result rather than throwing when the source is missing, so a
 * broken widget never breaks the dashboard (FR-024). It does NOT fetch — the caller (server/web) feeds
 * it the set of existing source ids / available analytics and renders the resolution result.
 */
import type { Widget, WidgetKind } from './dashboard';

/** A widget bound to a Saved-View node. */
export interface SavedViewResolution {
  status: 'saved-view';
  widgetId: string;
  viewId: string;
}

/** A named backend analytic the widget surfaces (forecast/cycle-time/cpm/board). */
export interface AnalyticDescriptor {
  name: 'forecast' | 'cycle-time' | 'cpm' | 'board';
  params: Record<string, unknown>;
}

/** A widget bound to a backend analytic. */
export interface AnalyticResolution {
  status: 'analytic';
  widgetId: string;
  descriptor: AnalyticDescriptor;
}

/** The graceful degradation when the backing source is missing/unavailable (FR-024, never throws). */
export interface UnavailableResolution {
  status: 'source-unavailable';
  widgetId: string;
  reason: 'MISSING_SAVED_VIEW' | 'MISSING_ANALYTIC';
  sourceRef: string;
}

export type WidgetResolution = SavedViewResolution | AnalyticResolution | UnavailableResolution;

/** Only a `saved-view` widget binds to a Saved-View NODE; every other kind is a backend analytic. */
const SAVED_VIEW_KINDS: readonly WidgetKind[] = ['saved-view'];

/** Map a kind to its analytic descriptor name. */
function analyticName(kind: WidgetKind): AnalyticDescriptor['name'] | null {
  switch (kind) {
    case 'forecast':
      return 'forecast';
    case 'cycle-time':
      return 'cycle-time';
    case 'cpm':
      return 'cpm';
    case 'board':
      return 'board';
    default:
      return null;
  }
}

/** Inputs the resolver consults to decide availability without fetching. */
export interface ResolutionContext {
  /** The set of Saved-View node ids that currently exist in the workspace (for saved-view/board). */
  existingViewIds: ReadonlySet<string>;
  /** The set of analytic descriptor names currently available on the backend. */
  availableAnalytics: ReadonlySet<string>;
}

/**
 * Resolve one widget against the context. A `saved-view`/`board` widget resolves to its `viewId` when
 * that View exists, else `source-unavailable` (MISSING_SAVED_VIEW). An analytic widget resolves to its
 * descriptor when that analytic is available, else `source-unavailable` (MISSING_ANALYTIC). Never throws.
 */
export function resolveWidget(widget: Widget, ctx: ResolutionContext): WidgetResolution {
  if (SAVED_VIEW_KINDS.includes(widget.kind)) {
    if (!ctx.existingViewIds.has(widget.sourceRef)) {
      return {
        status: 'source-unavailable',
        widgetId: widget.id,
        reason: 'MISSING_SAVED_VIEW',
        sourceRef: widget.sourceRef,
      };
    }
    return { status: 'saved-view', widgetId: widget.id, viewId: widget.sourceRef };
  }

  const name = analyticName(widget.kind);
  if (name === null || !ctx.availableAnalytics.has(name)) {
    return {
      status: 'source-unavailable',
      widgetId: widget.id,
      reason: 'MISSING_ANALYTIC',
      sourceRef: widget.sourceRef,
    };
  }
  return {
    status: 'analytic',
    widgetId: widget.id,
    descriptor: { name, params: { ...(widget.displayOptions ?? {}) } },
  };
}
