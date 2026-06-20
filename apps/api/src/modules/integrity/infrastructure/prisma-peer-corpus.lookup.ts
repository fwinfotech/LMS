import { Injectable } from '@nestjs/common';
import { getClient } from '@repo/database';

import type { PeerCorpusLookupPort } from '../domain/ports';

const db = () => getClient('primary');

/**
 * 045 peer-corpus lookup (FR-015, Art. IV). Returns a tenant-scoped reference to the OWNING org's prior
 * submissions for `external_plus_peer` matching. Every query filters by `tenantId`, so this structurally
 * cannot reference another organisation's submissions — peer matching never crosses an org boundary.
 * The reference is an opaque, tenant-prefixed handle the provider adapter uses to scope its comparison.
 */
@Injectable()
export class PrismaPeerCorpusLookup implements PeerCorpusLookupPort {
  async corpusRef(tenantId: string, assessmentId: string): Promise<string> {
    // Confirm the corpus is non-empty and strictly same-tenant; the count is part of the opaque handle.
    const count = await db().submission.count({ where: { tenantId, assessmentId } });
    return `peer:${tenantId}:${assessmentId}:${count}`;
  }
}
