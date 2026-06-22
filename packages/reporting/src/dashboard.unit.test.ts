import { describe, expect, it } from 'vitest';

import {
  addWidget,
  cloneDashboard,
  defaultLayout,
  isWidgetKind,
  makeDashboard,
  moveWidget,
  removeWidget,
  reorderWidgets,
  type Widget,
} from './dashboard';

const mkWidget = (id: string, order: number, sourceRef = 'view-' + id): Widget => ({
  id,
  kind: 'saved-view',
  layout: defaultLayout(),
  sourceRef,
  order,
});

describe('dashboard model (049 T007)', () => {
  it('isWidgetKind validates the kind union', () => {
    expect(isWidgetKind('forecast')).toBe(true);
    expect(isWidgetKind('cpm')).toBe(true);
    expect(isWidgetKind('nope')).toBe(false);
    expect(isWidgetKind(42)).toBe(false);
  });

  it('makeDashboard normalizes widget order to a dense 0..n-1 sequence', () => {
    const d = makeDashboard({
      id: 'd1',
      workspaceId: 'w',
      createdBy: 'u1',
      title: 'My board',
      widgets: [mkWidget('b', 5), mkWidget('a', 2)],
    });
    expect(d.widgets.map((w) => w.id)).toEqual(['a', 'b']);
    expect(d.widgets.map((w) => w.order)).toEqual([0, 1]);
    expect(d.createdBy).toBe('u1');
  });

  it('addWidget appends and renumbers; the original is untouched', () => {
    const d0 = makeDashboard({ id: 'd', workspaceId: 'w', title: 't', widgets: [mkWidget('a', 0)] });
    const d1 = addWidget(d0, mkWidget('b', 9));
    expect(d1.widgets.map((w) => w.id)).toEqual(['a', 'b']);
    expect(d1.widgets.map((w) => w.order)).toEqual([0, 1]);
    expect(d0.widgets).toHaveLength(1); // immutable
  });

  it('removeWidget drops only the named widget', () => {
    const d = makeDashboard({
      id: 'd',
      workspaceId: 'w',
      title: 't',
      widgets: [mkWidget('a', 0), mkWidget('b', 1), mkWidget('c', 2)],
    });
    const after = removeWidget(d, 'b');
    expect(after.widgets.map((w) => w.id)).toEqual(['a', 'c']);
    expect(after.widgets.map((w) => w.order)).toEqual([0, 1]);
  });

  it('moveWidget replaces only the target layout', () => {
    const d = makeDashboard({ id: 'd', workspaceId: 'w', title: 't', widgets: [mkWidget('a', 0)] });
    const after = moveWidget(d, 'a', { x: 3, y: 2, w: 5, h: 4 });
    expect(after.widgets[0]!.layout).toEqual({ x: 3, y: 2, w: 5, h: 4 });
  });

  it('reorderWidgets honors the id sequence and tails unnamed widgets', () => {
    const d = makeDashboard({
      id: 'd',
      workspaceId: 'w',
      title: 't',
      widgets: [mkWidget('a', 0), mkWidget('b', 1), mkWidget('c', 2)],
    });
    const after = reorderWidgets(d, ['c', 'a']);
    expect(after.widgets.map((w) => w.id)).toEqual(['c', 'a', 'b']);
  });

  it('cloneDashboard produces a new id, new widget ids, copied layout, new owner', () => {
    const d = makeDashboard({
      id: 'orig',
      workspaceId: 'w',
      createdBy: 'owner',
      title: 'Original',
      widgets: [mkWidget('w1', 0, 'view-1'), mkWidget('w2', 1, 'view-2')],
    });
    const clone = cloneDashboard(d, {
      newId: 'clone-1',
      newWidgetId: (_w, i) => `cw-${i}`,
      clonedBy: 'cloner',
    });
    expect(clone.id).toBe('clone-1');
    expect(clone.createdBy).toBe('cloner');
    expect(clone.title).toBe('Original (copy)');
    expect(clone.widgets.map((w) => w.id)).toEqual(['cw-0', 'cw-1']);
    // Sources + layout are copied, not shared by reference.
    expect(clone.widgets.map((w) => w.sourceRef)).toEqual(['view-1', 'view-2']);
    expect(clone.widgets[0]!.layout).toEqual(d.widgets[0]!.layout);
    expect(clone.widgets[0]!.layout).not.toBe(d.widgets[0]!.layout);
    // The original is untouched.
    expect(d.id).toBe('orig');
    expect(d.widgets.map((w) => w.id)).toEqual(['w1', 'w2']);
  });
});
