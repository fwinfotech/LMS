import { SelectionModel } from '@novaflow/view-blocks';
import { beforeEach, describe, expect, it } from 'vitest';

import { useSelection } from './selection';

/**
 * The Zustand selection slice (045 US3): toggle / clear / prune delegate to the immutable
 * SelectionModel and the state is ephemeral.
 */
describe('selection store', () => {
  beforeEach(() => {
    useSelection.setState({ selection: new SelectionModel() });
  });

  it('toggles a node on and off', () => {
    useSelection.getState().toggle('a');
    expect(useSelection.getState().selection.has('a')).toBe(true);
    useSelection.getState().toggle('a');
    expect(useSelection.getState().selection.has('a')).toBe(false);
  });

  it('multi-selects', () => {
    useSelection.getState().toggle('a');
    useSelection.getState().toggle('b');
    expect(useSelection.getState().selection.ids().sort()).toEqual(['a', 'b']);
  });

  it('clears the selection', () => {
    useSelection.getState().toggle('a');
    useSelection.getState().clear();
    expect(useSelection.getState().selection.size).toBe(0);
  });

  it('prunes to the current result set (INV-SELECTION-PRUNE delegate)', () => {
    useSelection.getState().toggle('a');
    useSelection.getState().toggle('b');
    useSelection.getState().prune(['a']); // 'b' was deleted/filtered out
    expect(useSelection.getState().selection.has('a')).toBe(true);
    expect(useSelection.getState().selection.has('b')).toBe(false);
  });

  it('every op produces a new immutable model (no in-place mutation)', () => {
    const before = useSelection.getState().selection;
    useSelection.getState().toggle('a');
    const after = useSelection.getState().selection;
    expect(after).not.toBe(before);
    expect(before.size).toBe(0);
  });
});
