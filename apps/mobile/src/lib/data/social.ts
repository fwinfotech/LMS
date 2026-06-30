/**
 * Social view models + defensive mappers (slice 212): course ratings, reviews, and discussion threads
 * + posts. DMs are deferred to a follow-up. Same never-throw envelope discipline as the other mappers.
 */
export interface RatingSummary {
  average: number | null;
  count: number;
}

export interface ReviewView {
  id: string;
  stars: number;
  comment: string | null;
  createdAt: string;
}

export interface ThreadSummary {
  id: string;
  title: string;
  kind: string;
  createdAt: string;
}

export interface ThreadPost {
  id: string;
  body: string;
  authorId: string;
  depth: number;
  state: string;
  createdAt: string;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}
function unwrap(body: unknown): unknown {
  if (isRecord(body) && 'data' in body) return body['data'];
  return body;
}
function str(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}
function intOr(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}
function numOrNull(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** Pull an array out of `data` whether it's a bare array or wrapped as `{ items|reviews|posts: [] }`. */
function arrayFrom(data: unknown, ...keys: string[]): unknown[] {
  if (Array.isArray(data)) return data;
  if (isRecord(data)) {
    for (const k of keys) {
      const v = data[k];
      if (Array.isArray(v)) return v;
    }
  }
  return [];
}

export function mapRating(body: unknown): RatingSummary {
  const d = unwrap(body);
  const r = isRecord(d) ? d : {};
  return { average: numOrNull(r['average']), count: intOr(r['count'], 0) };
}

export function mapReviews(body: unknown): ReviewView[] {
  return arrayFrom(unwrap(body), 'items', 'reviews')
    .filter(isRecord)
    .map((r) => ({
      id: str(r['id']),
      stars: intOr(r['stars'], 0),
      comment: typeof r['comment'] === 'string' ? r['comment'] : null,
      createdAt: str(r['createdAt']),
    }))
    .filter((r) => r.id.length > 0);
}

export function mapThreads(body: unknown): ThreadSummary[] {
  return arrayFrom(unwrap(body), 'items', 'threads')
    .filter(isRecord)
    .map((r) => ({
      id: str(r['id']),
      title: str(r['title']),
      kind: str(r['kind']),
      createdAt: str(r['createdAt']),
    }))
    .filter((t) => t.id.length > 0);
}

/** Flattens the (possibly nested) post tree into a preorder list carrying each post's depth. */
export function mapPosts(body: unknown): ThreadPost[] {
  const roots = arrayFrom(unwrap(body), 'posts', 'items');
  const out: ThreadPost[] = [];
  const walk = (node: unknown, depth: number): void => {
    if (!isRecord(node)) return;
    const id = str(node['id']);
    if (id.length > 0) {
      out.push({
        id,
        body: str(node['body']),
        authorId: str(node['authorId']),
        depth: intOr(node['depth'], depth),
        state: str(node['state'], 'visible'),
        createdAt: str(node['createdAt']),
      });
    }
    const replies = node['replies'];
    if (Array.isArray(replies)) for (const child of replies) walk(child, depth + 1);
  };
  for (const root of roots) walk(root, 0);
  return out;
}
