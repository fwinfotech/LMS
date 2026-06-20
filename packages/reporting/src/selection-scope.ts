/**
 * Selection → widget scope mapper (049 T027, FR-008/FR-009/FR-010/FR-011). Given the live shared
 * {@link SelectionModel} (from @novaflow/view-blocks) and a resolved widget, decide whether the
 * selection APPLIES to that widget and, if so, produce the narrowed node-id scope; otherwise return a
 * `not-applicable` marker (never an error, FR-009). The selection is ALWAYS pruned to existing node ids
 * first so a widget never references a deleted node (FR-011, the selection-prune invariant).
 *
 * Pure + framework-agnostic. "Applies?" is decided by whether the widget's dimension can be narrowed by
 * the selected ids — modeled here as: a widget that honors node-id selection (saved-view/board and the
 * node-scoped analytics) applies; an analytic with no per-node scoping does not.
 */
import type { SelectionModel } from '@novaflow/view-blocks';

import type { WidgetResolution } from './widget-resolution';

/** The selection applies: the widget should re-query/recompute for exactly these node ids. */
export interface NarrowedScope {
  applies: true;
  /** The pruned, selected node ids to scope the widget to (non-empty). */
  nodeIds: string[];
}

/** The selection does not apply (empty selection, or a widget whose dimension cannot honor it). */
export interface NotApplicableScope {
  applies: false;
  reason: 'EMPTY_SELECTION' | 'DIMENSION_MISMATCH' | 'SOURCE_UNAVAILABLE';
}

export type WidgetScope = NarrowedScope | NotApplicableScope;

/** Analytic descriptors that can be re-scoped to a set of selected node ids (FR-009). */
const NODE_SCOPED_ANALYTICS = new Set(['forecast', 'cycle-time', 'cpm', 'board']);

/**
 * Prune a selection to ids that still exist, then map it onto a resolved widget. The pruning step is
 * the safety property: after it, the returned scope can never reference a deleted node (FR-011).
 *
 * @param selection the live cross-widget selection
 * @param resolution the widget's resolution result (saved-view / analytic / source-unavailable)
 * @param existingIds the set of node ids that currently exist (for pruning)
 */
export function scopeForWidget(
  selection: SelectionModel,
  resolution: WidgetResolution,
  existingIds: Iterable<string>,
): WidgetScope {
  const pruned = selection.prune(existingIds);
  if (pruned.size === 0) return { applies: false, reason: 'EMPTY_SELECTION' };

  // A widget whose source is unavailable degrades to "not applicable" — never narrowed (FR-024).
  if (resolution.status === 'source-unavailable') {
    return { applies: false, reason: 'SOURCE_UNAVAILABLE' };
  }

  // saved-view / board widgets always honor a node-id selection (highlight/narrow the matching rows).
  if (resolution.status === 'saved-view') {
    return { applies: true, nodeIds: pruned.ids() };
  }

  // analytic widgets apply only when the analytic supports per-node scoping (FR-009 dimension match).
  if (NODE_SCOPED_ANALYTICS.has(resolution.descriptor.name)) {
    return { applies: true, nodeIds: pruned.ids() };
  }
  return { applies: false, reason: 'DIMENSION_MISMATCH' };
}

/**
 * Prune a selection to existing node ids — the standalone safety operation underpinning FR-011 and the
 * selection-scope invariant. Re-exports the SelectionModel.prune contract at the reporting boundary so
 * callers (server/web) don't reach into view-blocks for it.
 */
export function pruneSelection(selection: SelectionModel, existingIds: Iterable<string>): SelectionModel {
  return selection.prune(existingIds);
}
