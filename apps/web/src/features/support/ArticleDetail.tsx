import { Card, PageHeader } from '@repo/ui-web';
import type { ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';

import { useHelpArticle } from '../../lib/api-hooks';

/**
 * Help article detail (054 GET /help/articles/{idOrSlug}). Renders the localized title + body (the
 * server resolves locale with `en` fallback). A draft/foreign-tenant article is 404 → not-found state.
 * Body is plain text (D13) — rendered with preserved line breaks, never as raw HTML.
 */
export const ArticleDetail = (): ReactNode => {
  const { idOrSlug } = useParams<{ idOrSlug: string }>();
  const { data, isLoading, isError } = useHelpArticle(idOrSlug ?? '');

  return (
    <div>
      <PageHeader
        eyebrow="Help center"
        title={data?.title ?? 'Article'}
        actions={
          <Link
            to="/help"
            style={{ textDecoration: 'none', color: 'var(--primary)', fontSize: 13 }}
          >
            ← All articles
          </Link>
        }
      />

      {isLoading ? <p style={{ color: 'var(--muted)' }}>Loading…</p> : null}

      {isError ? (
        <Card>
          <p role="alert" style={{ margin: 0, color: 'var(--muted)' }}>
            We couldn’t find that article. It may have been moved or unpublished.{' '}
            <Link to="/help">Back to help center →</Link>
          </p>
        </Card>
      ) : null}

      {!isLoading && !isError && data !== undefined ? (
        <Card>
          <article
            style={{
              fontSize: 13.5,
              lineHeight: 1.65,
              color: 'var(--text)',
              whiteSpace: 'pre-wrap',
            }}
          >
            {data.body}
          </article>
        </Card>
      ) : null}
    </div>
  );
};
