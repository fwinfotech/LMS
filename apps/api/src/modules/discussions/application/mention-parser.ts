import { Inject, Injectable } from '@nestjs/common';

import { MENTION_RESOLVER } from '../discussions.tokens';
import type { MentionResolverPort } from '../domain/ports';

/** `@handle` token: letters, digits, dot, underscore, hyphen (a normalized displayName). */
const MENTION_RE = /@([a-zA-Z0-9._-]+)/g;

/**
 * 049 — server-side mention parsing (INV-11). Extracts distinct `@handle` tokens from a body and resolves
 * them, via the {@link MentionResolverPort}, to course-participant account ids ONLY; a mention of a
 * non-participant is dropped (no notification, no existence leak). The author never receives their own
 * mention.
 */
@Injectable()
export class MentionParser {
  constructor(@Inject(MENTION_RESOLVER) private readonly resolver: MentionResolverPort) {}

  /** Pure token extraction (distinct, case-insensitive-normalized). */
  static extractHandles(body: string): string[] {
    const seen = new Set<string>();
    for (const m of body.matchAll(MENTION_RE)) {
      const handle = m[1];
      if (handle !== undefined) seen.add(handle.toLowerCase());
    }
    return [...seen];
  }

  /** Resolve to distinct eligible recipient account ids, excluding the author. */
  async resolve(
    tenantId: string,
    courseId: string,
    body: string,
    authorId: string,
  ): Promise<string[]> {
    const handles = MentionParser.extractHandles(body);
    if (handles.length === 0) return [];
    const ids = await this.resolver.resolve(tenantId, courseId, handles);
    return [...new Set(ids)].filter((id) => id !== authorId);
  }
}
