import { SelectionModel } from '@novaflow/view-blocks';
import { create } from 'zustand';

/**
 * Ephemeral cross-block selection (045 US3, FR-019..FR-022). A single immutable {@link SelectionModel}
 * shared by every view block: selecting a node in one block reflects in all blocks that display it.
 * Per session, NEVER persisted (FR-022). Every op delegates to the immutable model (returns a new
 * value) so React re-renders cleanly. `prune` is called on every result-set change (delete/filter/
 * collection switch) so the selection never references an absent node (INV-SELECTION-PRUNE).
 */
export interface SelectionState {
  selection: SelectionModel;
  toggle: (id: string) => void;
  clear: () => void;
  prune: (resultIds: Iterable<string>) => void;
}

export const useSelection = create<SelectionState>((set) => ({
  selection: new SelectionModel(),
  toggle: (id) => set((s) => ({ selection: s.selection.toggle(id) })),
  clear: () => set((s) => ({ selection: s.selection.cleared() })),
  prune: (resultIds) => set((s) => ({ selection: s.selection.prune(resultIds) })),
}));
