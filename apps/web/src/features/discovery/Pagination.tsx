import { Button } from '@repo/ui-web';
import { type ReactNode } from 'react';

/**
 * Simple page-stepper for the catalog results (047 pagination). Prev/Next over the server's total/limit;
 * disabled at the bounds. Pure — the parent owns the active page and refetch.
 */
export const Pagination = ({
  page,
  limit,
  total,
  onPage,
}: {
  page: number;
  limit: number;
  total: number;
  onPage: (p: number) => void;
}): ReactNode => {
  const pageCount = Math.max(1, Math.ceil(total / limit));
  if (pageCount <= 1) return null;
  return (
    <nav
      aria-label="Pagination"
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 12,
        marginTop: 18,
      }}
    >
      <Button variant="secondary" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        Previous
      </Button>
      <span style={{ fontSize: 13, color: 'var(--muted)' }} aria-live="polite">
        Page {page} of {pageCount}
      </span>
      <Button variant="secondary" disabled={page >= pageCount} onClick={() => onPage(page + 1)}>
        Next
      </Button>
    </nav>
  );
};
