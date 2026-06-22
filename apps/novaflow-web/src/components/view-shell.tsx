import type { SavedView } from '@repo/novaflow-api-client';
import { buildNovaQL, type Collection, emptyFilter, type FilterState, isCollection } from '@repo/view-blocks';
import { useEffect, useState } from 'react';

import { useNodes } from '../hooks/use-nodes';
import { useSelection } from '../store/selection';
import { EmptyState, t } from '../ui';
import { FilterBar } from './filter-bar';
import { SavedViewsPanel } from './saved-views-panel';
import { ErrorBanner, Loading } from './status';

const RENDERERS = ['kanban', 'table', 'timeline', 'calendar'] as const;
export type Renderer = (typeof RENDERERS)[number];
const KNOWN = new Set<string>(RENDERERS);

/**
 * Shared view chrome (045 US1/US2, FR-008/FR-009/FR-017/FR-021). Wraps a layout with the filter bar +
 * collection selector + the saved-views panel; holds the collection + filter + active-renderer state;
 * surfaces an inline error banner (machine-readable code + parser line/col via ErrorBanner) while
 * RETAINING the last good results; shows an explicit empty state distinct from loading/error; and prunes
 * the cross-block selection to the current result set on every change (INV-SELECTION-PRUNE, FR-021).
 *
 * Opening a saved view restores its collection, runs its exact stored NovaQL, and drives the renderer
 * named in its RenderClause (unknown → table with a non-blocking notice, FR-017). The child layout is a
 * render-prop receiving the active collection + filters + raw query; it fetches via the SAME
 * workspace-scoped TanStack key as the shell, so there is one network call.
 */
export interface ViewShellProps {
  initialCollection?: Collection;
  /** The renderer this route opens with (a saved view may override it). */
  initialRenderer?: Renderer;
  /** Render-prop for the active layout. `renderer` lets the shell pick the layout for a saved view. */
  children: (props: { collection: Collection; filters: FilterState; rawQuery?: string; renderer: Renderer }) => React.ReactNode;
}

export function ViewShell({ initialCollection = 'tasks', initialRenderer = 'table', children }: ViewShellProps) {
  const [collection, setCollection] = useState<Collection>(initialCollection);
  const [filters, setFilters] = useState<FilterState>(emptyFilter());
  const [rawQuery, setRawQuery] = useState<string | undefined>(undefined);
  const [renderer, setRenderer] = useState<Renderer>(initialRenderer);
  const [notice, setNotice] = useState<string | null>(null);
  const { data, isLoading, error } = useNodes(collection, filters, rawQuery);
  const prune = useSelection((s) => s.prune);

  // Prune the selection to the current result set whenever it changes (FR-021).
  useEffect(() => {
    if (data) prune(data.map((n) => n.id));
  }, [data, prune]);

  // Editing the filter bar drops any saved-view raw-query override (back to a live filter).
  const onCollectionChange = (c: Collection) => {
    setCollection(c);
    setRawQuery(undefined);
    setNotice(null);
  };
  const onFiltersChange = (f: FilterState) => {
    setFilters(f);
    setRawQuery(undefined);
    setNotice(null);
  };

  const openSavedView = (view: SavedView) => {
    if (isCollection(view.collection)) setCollection(view.collection);
    setRawQuery(view.query);
    const requested = view.render.renderer;
    if (KNOWN.has(requested)) {
      setRenderer(requested as Renderer);
      setNotice(null);
    } else {
      setRenderer('table'); // unknown renderer → table fallback (FR-017)
      setNotice(`Unknown renderer "${requested}" — showing as table.`);
    }
  };

  const currentView = () => ({
    name: 'Untitled view',
    collection,
    query: rawQuery ?? buildNovaQL(collection, filters),
    render: { renderer, options: {} as Record<string, string> },
  });

  const isEmpty = !isLoading && !error && (data?.length ?? 0) === 0;

  return (
    <div>
      <FilterBar collection={collection} onCollectionChange={onCollectionChange} filters={filters} onFiltersChange={onFiltersChange} />
      {notice && (
        <div role="status" style={{ padding: t.space2, color: t.textMuted, fontSize: t.fontXs }}>
          {notice}
        </div>
      )}
      {error && <ErrorBanner error={error} />}
      {isLoading && <Loading />}
      {isEmpty ? (
        <div style={{ padding: t.space4 }}>
          <EmptyState kind="no-data" title="No matching nodes" body="No nodes match the current filter." />
        </div>
      ) : (
        children({ collection, filters, rawQuery, renderer })
      )}
      <SavedViewsPanel currentView={currentView} onOpen={openSavedView} />
    </div>
  );
}
