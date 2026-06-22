import { describe, expect, it } from 'vitest';

import {
  deserializeSavedView,
  isKnownRenderer,
  parseRender,
  type SavedView,
  serializeRender,
  serializeSavedView,
} from './saved-view';

/**
 * Saved-view (de)serialization (045 US2): a SavedView round-trips through `View` node properties with
 * full fidelity; an unknown renderer falls back to `table` so a saved view always opens.
 */
describe('saved-view: serialize/deserialize round trip', () => {
  const view: Omit<SavedView, 'id'> = {
    name: 'My open epics',
    collection: 'epics',
    query: 'epics(filter: {status: "open"}) sort: due desc',
    render: { renderer: 'kanban', options: { columns: 'status' } },
  };

  it('serializes to View-node properties', () => {
    const props = serializeSavedView(view);
    expect(props).toEqual({
      name: 'My open epics',
      collection: 'epics',
      query: 'epics(filter: {status: "open"}) sort: due desc',
      render: { renderer: 'kanban', options: { columns: 'status' } },
    });
  });

  it('round-trips through a View node with no fidelity loss', () => {
    const props = serializeSavedView(view);
    const { view: back } = deserializeSavedView({ id: 'v1', properties: props as unknown as Record<string, unknown> });
    expect(back.id).toBe('v1');
    expect(back.name).toBe(view.name);
    expect(back.collection).toBe('epics');
    expect(back.query).toBe(view.query);
    expect(back.render).toEqual(view.render);
  });

  it('an Epic-collection view reopens as the epics collection (un-hardcoded persists)', () => {
    const props = serializeSavedView(view);
    const { view: back } = deserializeSavedView({ id: 'v2', properties: props as unknown as Record<string, unknown> });
    expect(back.collection).toBe('epics');
    expect(back.query.startsWith('epics(')).toBe(true);
  });
});

describe('saved-view: render clause', () => {
  it('serializeRender sorts option keys for a byte-stable form', () => {
    const a = serializeRender({ renderer: 'table', options: { b: '2', a: '1' } });
    expect(Object.keys(a.options)).toEqual(['a', 'b']);
  });

  it('parseRender falls back to table on an unknown renderer and flags it', () => {
    const { render, unknownRenderer } = parseRender({ renderer: 'gantt', options: {} });
    expect(render.renderer).toBe('table');
    expect(unknownRenderer).toBe(true);
  });

  it('parseRender keeps a known renderer and its options', () => {
    const { render, unknownRenderer } = parseRender({ renderer: 'calendar', options: { dateField: 'due' } });
    expect(render.renderer).toBe('calendar');
    expect(render.options).toEqual({ dateField: 'due' });
    expect(unknownRenderer).toBe(false);
  });

  it('parseRender tolerates a missing/malformed value (always openable)', () => {
    expect(parseRender(undefined).render.renderer).toBe('table');
    expect(parseRender(null).render.renderer).toBe('table');
    expect(parseRender('nonsense').render.renderer).toBe('table');
  });

  it('isKnownRenderer recognises the v1 renderers only', () => {
    for (const r of ['kanban', 'table', 'timeline', 'calendar']) expect(isKnownRenderer(r)).toBe(true);
    expect(isKnownRenderer('gantt')).toBe(false);
  });
});

describe('saved-view: deserialize defaults', () => {
  it('an unknown stored collection falls back to tasks', () => {
    const { view } = deserializeSavedView({ id: 'v', properties: { collection: 'widgets', name: 'X' } });
    expect(view.collection).toBe('tasks');
  });
});
