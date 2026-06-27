import type { Pool } from '@repo/novaflow-database';

import type { ProviderAccountResolver } from '../../identity/application/provider-resolver.registry';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Resolver for the `workspace` (NovaFlow) product, registered into the identity `ProviderResolverRegistry`
 * so a Lumen account can link its NovaFlow account (integration workstream A). NovaFlow identity lives in
 * the raw `novaflow` schema (not Prisma), so this reads it over the workspace pool. Tables are qualified
 * explicitly (`novaflow.accounts`) rather than relying on the pool's search_path. `byId` guards non-uuid
 * ids (the column is a uuid — an unguarded cast would 500); `byEmail` matches the schema's
 * `lower(email)` unique index. Erased (`deleted`) accounts are not linkable.
 */
export function createWorkspaceAccountResolver(pool: Pool): ProviderAccountResolver {
  return {
    byId: async (providerAccountId) => {
      if (!UUID_RE.test(providerAccountId)) return null;
      const { rows } = await pool.query<{ email: string }>(
        `SELECT email FROM novaflow.accounts WHERE id = $1 AND deleted IS NULL LIMIT 1`,
        [providerAccountId],
      );
      return rows[0] ? { email: rows[0].email } : null;
    },
    byEmail: async (email) => {
      const { rows } = await pool.query<{ id: string }>(
        `SELECT id FROM novaflow.accounts WHERE lower(email) = lower($1) AND deleted IS NULL LIMIT 1`,
        [email],
      );
      return rows[0] ? { id: rows[0].id } : null;
    },
  };
}
