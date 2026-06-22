import type { ActivityItem } from '@repo/novaflow-api-client';

import { useActivity } from '../hooks/use-activity';
import { button, theme } from '../theme';
import { Empty, ErrorBanner, Loading } from './status';

const REMOVED_ACTOR_LABEL = 'a removed member';

/** Deep-link href for a document item (FR-015). A missing/NaN version degrades to the doc history view. */
function deepLinkHref(item: ActivityItem): string | null {
  if (!item.deepLink) return null;
  const { docId, version } = item.deepLink;
  if (!Number.isFinite(version)) return `/history?doc=${encodeURIComponent(docId)}`;
  return `/history?doc=${encodeURIComponent(docId)}&version=${version}`;
}

const actorLabel = (actorId: string | null): string =>
  actorId === null || actorId === '' ? REMOVED_ACTOR_LABEL : actorId;

/**
 * Workspace activity feed (042 US3). A merged, reverse-chronological stream of plain-language items;
 * document items deep-link into time-travel at the exact version (FR-015). Older items load
 * incrementally (FR-016) via the infinite-query hook. A removed/pseudonymized actor renders a
 * placeholder (FR-023). On error it renders a banner, never a blank screen (Art. IX).
 */
export function ActivityFeed() {
  const feed = useActivity();
  const items: ActivityItem[] = feed.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <div style={{ padding: 16, color: theme.text, maxWidth: 760 }}>
      <h2 style={{ fontSize: 18, marginBottom: 12 }}>Activity</h2>

      {feed.isLoading && <Loading label="Loading activity…" />}
      {feed.error != null && <ErrorBanner error={feed.error} />}
      {feed.data && items.length === 0 && <Empty label="No activity yet." />}

      {items.length > 0 && (
        <ul style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {items.map((item) => {
            const href = deepLinkHref(item);
            return (
              <li
                key={item.id}
                style={{ padding: '8px 0', borderTop: `1px solid ${theme.border}`, display: 'flex', gap: 12, alignItems: 'baseline' }}
              >
                <span style={{ color: theme.muted, fontSize: 11, fontFamily: 'ui-monospace, monospace', minWidth: 160 }}>
                  {item.created}
                </span>
                <span style={{ flex: 1 }}>
                  {item.actorId === null || item.actorId === '' ? <em>{actorLabel(item.actorId)}</em> : null}
                  {href ? (
                    <a href={href} style={{ color: theme.accent, textDecoration: 'none' }}>
                      {item.description}
                    </a>
                  ) : (
                    <span>{item.description}</span>
                  )}
                </span>
              </li>
            );
          })}
        </ul>
      )}

      {feed.hasNextPage && (
        <button
          type="button"
          style={{ ...button, marginTop: 12 }}
          disabled={feed.isFetchingNextPage}
          onClick={() => void feed.fetchNextPage()}
        >
          {feed.isFetchingNextPage ? 'Loading…' : 'Load older'}
        </button>
      )}
    </div>
  );
}
