import { SelectionModel } from '@novaflow/view-blocks';
import { useCallback, useMemo, useState } from 'react';

/**
 * 049 shared cross-widget selection (T028, FR-008/FR-010/FR-011). One SelectionModel per open
 * dashboard, exposed to every widget so a selection in one re-scopes the others. Selection is
 * transient UI state (never persisted graph data) and is always exposed PRUNED to existing ids so no
 * widget references a deleted node (FR-011). Backed by component state (per-dashboard instance) — the
 * SelectionModel itself is immutable, so each op produces a new model.
 */
export interface DashboardSelection {
  /** The live selection, pruned to `existingIds`. */
  selection: SelectionModel;
  toggle: (id: string) => void;
  selectMany: (ids: string[]) => void;
  clear: () => void;
  has: (id: string) => boolean;
}

export function useDashboardSelection(existingIds: readonly string[]): DashboardSelection {
  const [model, setModel] = useState<SelectionModel>(() => new SelectionModel());

  // Always expose the PRUNED selection so callers never see a deleted-node reference (FR-011).
  const pruned = useMemo(() => model.prune(existingIds), [model, existingIds]);

  const toggle = useCallback((id: string) => setModel((m) => m.toggle(id)), []);
  const selectMany = useCallback((ids: string[]) => setModel((m) => m.withMany(ids)), []);
  const clear = useCallback(() => setModel((m) => m.cleared()), []);
  const has = useCallback((id: string) => pruned.has(id), [pruned]);

  return { selection: pruned, toggle, selectMany, clear, has };
}
