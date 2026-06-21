import { Card, PageHeader, SearchField } from '@repo/ui-web';
import type { ReactNode } from 'react';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { HelpCircleIcon } from '../../components/icons';
import { useFaqs, useHelpArticles, useHelpCategories } from '../../lib/api-hooks';
import { FeedbackForm } from './FeedbackForm';

/** A single article hit linking to its localized detail (054 GET /help/articles). */
const ArticleRow = ({
  articleId,
  slug,
  title,
  snippet,
}: {
  articleId: string;
  slug: string;
  title: string;
  snippet: string;
}): ReactNode => (
  <Link
    to={`/help/articles/${slug.length > 0 ? slug : articleId}`}
    style={{ textDecoration: 'none', color: 'inherit' }}
  >
    <div
      style={{
        padding: '12px 14px',
        borderRadius: 12,
        background: 'var(--surface-2)',
        border: '1px solid var(--border)',
      }}
    >
      <div style={{ fontSize: 13.5, fontWeight: 700 }}>{title}</div>
      {snippet.length > 0 ? (
        <div style={{ fontSize: 12, color: 'var(--faint)', marginTop: 3 }}>{snippet}</div>
      ) : null}
    </div>
  </Link>
);

/** A collapsible-free FAQ entry (054 GET /help/faqs). */
const FaqRow = ({ question, answer }: { question: string; answer: string }): ReactNode => (
  <div style={{ padding: '10px 0', borderBottom: '1px solid var(--border)' }}>
    <div style={{ fontSize: 13, fontWeight: 700 }}>{question}</div>
    <div style={{ fontSize: 12.5, color: 'var(--muted)', marginTop: 4 }}>{answer}</div>
  </div>
);

/**
 * Help center (054 surface) — signed-in members only (behind RequireAuth). Browse + keyword-SEARCH the
 * published KB by category, plus a curated FAQ list. Server resolves locale with `en` fallback.
 */
export const HelpCenter = (): ReactNode => {
  const [q, setQ] = useState('');
  const [categoryId, setCategoryId] = useState<string>('');

  const { data: categories } = useHelpCategories();
  const {
    data: articles,
    isLoading,
    isError,
  } = useHelpArticles(q, categoryId.length > 0 ? categoryId : undefined);
  const { data: faqs } = useFaqs();

  return (
    <div>
      <PageHeader
        eyebrow="Help center"
        title="How can we help?"
        actions={<SearchField placeholder="Search help articles…" value={q} onValueChange={setQ} />}
      />

      <div
        style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1.7fr) minmax(0,1fr)', gap: 14 }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {(categories ?? []).length > 0 ? (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <button
                type="button"
                onClick={() => setCategoryId('')}
                aria-pressed={categoryId === ''}
                style={chipStyle(categoryId === '')}
              >
                All
              </button>
              {(categories ?? []).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setCategoryId(c.id)}
                  aria-pressed={categoryId === c.id}
                  style={chipStyle(categoryId === c.id)}
                >
                  {c.name}
                </button>
              ))}
            </div>
          ) : null}

          {isLoading ? <p style={{ color: 'var(--muted)' }}>Loading…</p> : null}
          {isError ? <p role="alert">Couldn’t load help articles.</p> : null}

          {!isLoading && !isError && (articles ?? []).length === 0 ? (
            <Card>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <div
                  style={{
                    width: 38,
                    height: 38,
                    borderRadius: 11,
                    background: 'var(--primary)',
                    display: 'grid',
                    placeItems: 'center',
                    color: '#fff',
                    flexShrink: 0,
                  }}
                >
                  <HelpCircleIcon size={20} />
                </div>
                <p style={{ margin: 0, color: 'var(--muted)' }}>
                  {q.length > 0
                    ? `No articles match “${q}”. Try a different search.`
                    : 'No help articles here yet.'}
                </p>
              </div>
            </Card>
          ) : null}

          <div style={{ display: 'grid', gap: 8 }}>
            {(articles ?? []).map((a) => (
              <ArticleRow
                key={a.articleId}
                articleId={a.articleId}
                slug={a.slug}
                title={a.title}
                snippet={a.snippet}
              />
            ))}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Card>
            <div style={{ fontSize: 14, fontWeight: 800, marginBottom: 8 }}>FAQ</div>
            {(faqs ?? []).length === 0 ? (
              <p style={{ fontSize: 12.5, color: 'var(--faint)', margin: 0 }}>
                No FAQ entries yet.
              </p>
            ) : (
              <div>
                {(faqs ?? []).map((f) => (
                  <FaqRow key={f.id} question={f.question} answer={f.answer} />
                ))}
              </div>
            )}
            <div style={{ marginTop: 14, fontSize: 12.5, color: 'var(--muted)' }}>
              Still stuck? <Link to="/support">Contact support →</Link>
            </div>
          </Card>

          <FeedbackForm />
        </div>
      </div>
    </div>
  );
};

const chipStyle = (active: boolean): React.CSSProperties => ({
  padding: '6px 12px',
  borderRadius: 999,
  fontSize: 12,
  fontWeight: 700,
  cursor: 'pointer',
  border: '1px solid var(--border)',
  background: active ? 'var(--primary)' : 'var(--surface)',
  color: active ? 'var(--on-primary)' : 'var(--muted)',
});
