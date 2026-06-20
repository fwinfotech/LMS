/**
 * 049 (FR-027, Constitution X): the read-only mobile dashboard selector over `@novaflow/reporting`, so
 * mobile renders the SAME dashboard model as web with no duplicated logic. Re-exports the framework-
 * agnostic dashboard types + transforms + widget resolution + the selection→scope mapper, and adds a
 * tiny read-only view-model projecting a dashboard to an ordered, layout-bearing widget list.
 */
import {
  type Dashboard,
  normalizeOrder,
  resolveWidget,
  type Widget,
  type WidgetResolution,
} from '@novaflow/reporting';
import { SelectionModel } from '@novaflow/view-blocks';

export {
  type Dashboard,
  type ResolutionContext,
  resolveWidget,
  scopeForWidget,
  type Widget,
  type WidgetKind,
  type WidgetLayout,
  type WidgetResolution,
} from '@novaflow/reporting';

/** One placed widget in mobile render order, with its resolution (saved-view/analytic/unavailable). */
export interface MobileDashboardWidget {
  widget: Widget;
  resolution: WidgetResolution;
}

/** A read-only mobile view-model: the dashboard's widgets in order with each one resolved. */
export interface MobileDashboardView {
  id: string;
  title: string;
  widgets: MobileDashboardWidget[];
}

/**
 * Project a dashboard to the mobile read-only view-model. Resolution degrades a missing source to a
 * placeholder (FR-024) — it never throws. `existingViewIds`/`availableAnalytics` come from the caller.
 */
export function mobileDashboardView(
  dashboard: Dashboard,
  ctx: { existingViewIds: ReadonlySet<string>; availableAnalytics: ReadonlySet<string> },
): MobileDashboardView {
  return {
    id: dashboard.id,
    title: dashboard.title,
    widgets: normalizeOrder(dashboard.widgets).map((widget) => ({
      widget,
      resolution: resolveWidget(widget, ctx),
    })),
  };
}

/** Build a pruned selection from raw ids + the set of existing node ids (FR-011). */
export function mobileSelection(ids: Iterable<string>, existingIds: Iterable<string>): SelectionModel {
  return new SelectionModel(ids).prune(existingIds);
}

export { SelectionModel };
