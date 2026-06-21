import { PageHeader } from '@repo/ui-web';
import { type ReactNode, useState } from 'react';

import {
  type CatalogSearchParams,
  type FacetKey,
  useCatalogSearch,
  useEnroll,
  useMyEnrollments,
} from '../lib/api-hooks';
import { FacetFilters, type FacetSelection } from './discovery/FacetFilters';
import { Pagination } from './discovery/Pagination';
import { SearchResults } from './discovery/SearchResults';
import { Typeahead } from './discovery/Typeahead';

const PAGE_SIZE = 12;

/**
 * Course discovery (035 + 047). Faceted + ranked catalog search over `/v1/catalog/courses` with live facet
 * counts, debounced typeahead over `/v1/catalog/suggest`, pagination, and honest loading/empty/error states.
 * Server state lives only in the TanStack Query cache (Art. XVI) — this component owns just the UI selection.
 */
export const Catalog = (): ReactNode => {
  const [text, setText] = useState(''); // live keystrokes in the search box
  const [query, setQuery] = useState(''); // committed search term that drives results
  const [selection, setSelection] = useState<FacetSelection>({});
  const [page, setPage] = useState(1);

  const params: CatalogSearchParams = {
    q: query,
    ...(selection.level !== undefined ? { level: selection.level } : {}),
    ...(selection.language !== undefined ? { language: selection.language } : {}),
    ...(selection.priceBand !== undefined ? { priceBand: selection.priceBand } : {}),
    ...(selection.category !== undefined ? { category: selection.category } : {}),
    page,
    limit: PAGE_SIZE,
  };

  const { data, isLoading, isError, refetch } = useCatalogSearch(params);
  const { data: mine } = useMyEnrollments();
  const enroll = useEnroll();

  const enrolledIds = new Set((mine?.items ?? []).map((e) => e.courseId));
  const results = data?.items ?? [];
  const hasFilters = Object.values(selection).some((v) => v !== undefined && v.length > 0);

  const commitSearch = (v: string): void => {
    setQuery(v);
    setPage(1);
  };

  const toggleFacet = (facet: FacetKey, value: string): void => {
    setSelection((prev) => {
      const next = { ...prev };
      if (next[facet] === value) delete next[facet];
      else next[facet] = value;
      return next;
    });
    setPage(1);
  };

  const clearFacets = (): void => {
    setSelection({});
    setPage(1);
  };

  return (
    <div>
      <PageHeader
        eyebrow="Discover"
        title="Catalog"
        actions={<Typeahead value={text} onChange={setText} onSubmit={commitSearch} />}
      />

      <div
        style={{
          display: 'grid',
          gap: 18,
          gridTemplateColumns: 'minmax(0, 1fr)',
          alignItems: 'start',
        }}
      >
        <div
          style={{
            display: 'grid',
            gap: 18,
            gridTemplateColumns: 'minmax(220px, 260px) minmax(0, 1fr)',
            alignItems: 'start',
          }}
        >
          <FacetFilters
            facets={data?.facets}
            selection={selection}
            onToggle={toggleFacet}
            onClear={clearFacets}
          />

          <div>
            <SearchResults
              results={results}
              total={data?.total ?? 0}
              isLoading={isLoading}
              isError={isError}
              hasFilters={hasFilters}
              query={query}
              enrolledIds={enrolledIds}
              enrollingId={enroll.isPending ? (enroll.variables ?? null) : null}
              onEnroll={(id) => enroll.mutate(id)}
              onRetry={() => void refetch()}
            />
            <Pagination
              page={data?.page ?? page}
              limit={data?.limit ?? PAGE_SIZE}
              total={data?.total ?? 0}
              onPage={setPage}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
