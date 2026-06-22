import type { Installation, MarketplaceStore, PackageManifest, StoredPackage } from '@repo/marketplace';
import type { Pool } from '@repo/novaflow-database';
import { withTransaction } from '@repo/novaflow-database';

/**
 * 060 — the Postgres adapter for the marketplace {@link MarketplaceStore} port (Art. X). A
 * MarketplacePackage / PackageInstallation is a graph NODE (catalog + workspace-scoped install); the
 * package BYTES + detached signature live in `package_blobs`; the contributed egress domains of an
 * install live in `package_install_grants` so uninstall removes exactly those (no orphan, FR-042). A
 * published version is immutable (no UPDATE path is exposed).
 */
export class PgMarketplaceStore implements MarketplaceStore {
  constructor(private readonly pool: Pool) {}

  async savePackage(pkg: Omit<StoredPackage, 'id'>): Promise<StoredPackage> {
    return withTransaction(this.pool, async (client) => {
      const node = await client.query<{ id: string }>(
        `INSERT INTO nodes (workspace_id, type, properties)
         VALUES ($1, 'MarketplacePackage', $2::jsonb) RETURNING id`,
        [
          pkg.workspaceId,
          JSON.stringify({
            name: pkg.manifest.name,
            version: pkg.manifest.version,
            publisher: pkg.manifest.publisher,
            permissions: pkg.manifest.permissions,
            declaredEgress: pkg.manifest.declaredEgress,
            scanOk: pkg.scanOk,
            scanReason: pkg.scanReason,
          }),
        ],
      );
      const id = node.rows[0]!.id;
      await client.query(
        `INSERT INTO package_blobs (package_id, workspace_id, bytes, signature, public_key)
         VALUES ($1, $2, $3, $4, $5)`,
        [id, pkg.workspaceId, Buffer.from(pkg.bytes), pkg.signature, pkg.publicKey],
      );
      return { ...pkg, id };
    });
  }

  async getPackage(workspaceId: string, packageId: string): Promise<StoredPackage | null> {
    const { rows } = await this.pool.query<{
      properties: Record<string, unknown>;
      bytes: Buffer;
      signature: string;
      public_key: string;
    }>(
      `SELECT n.properties, b.bytes, b.signature, b.public_key
       FROM nodes n JOIN package_blobs b ON b.package_id = n.id
       WHERE n.id = $1 AND n.workspace_id = $2 AND n.type = 'MarketplacePackage' AND n.deleted IS NULL`,
      [packageId, workspaceId],
    );
    const r = rows[0];
    if (!r) return null;
    const p = r.properties;
    const manifest: PackageManifest = {
      name: String(p['name'] ?? ''),
      version: String(p['version'] ?? ''),
      publisher: String(p['publisher'] ?? ''),
      permissions: (p['permissions'] as string[]) ?? [],
      declaredEgress: (p['declaredEgress'] as string[]) ?? [],
      code: '',
    };
    return {
      id: packageId,
      workspaceId,
      manifest,
      bytes: new Uint8Array(r.bytes),
      signature: r.signature,
      publicKey: r.public_key,
      scanOk: p['scanOk'] === true,
      scanReason: (p['scanReason'] as string | null) ?? null,
    };
  }

  async versionExists(workspaceId: string, publisher: string, name: string, version: string): Promise<boolean> {
    const { rows } = await this.pool.query<{ n: string }>(
      `SELECT COUNT(*) AS n FROM nodes
       WHERE workspace_id = $1 AND type = 'MarketplacePackage' AND deleted IS NULL
         AND properties->>'publisher' = $2 AND properties->>'name' = $3 AND properties->>'version' = $4`,
      [workspaceId, publisher, name, version],
    );
    return Number(rows[0]?.n ?? 0) > 0;
  }

  async saveInstallation(install: Omit<Installation, 'id'>): Promise<Installation> {
    return withTransaction(this.pool, async (client) => {
      const node = await client.query<{ id: string }>(
        `INSERT INTO nodes (workspace_id, type, properties)
         VALUES ($1, 'PackageInstallation', $2::jsonb) RETURNING id`,
        [install.workspaceId, JSON.stringify({ packageId: install.packageId, contributedDomains: install.contributedDomains })],
      );
      const id = node.rows[0]!.id;
      for (const domain of install.contributedDomains) {
        await client.query(
          `INSERT INTO package_install_grants (workspace_id, installation_id, domain) VALUES ($1, $2, $3)`,
          [install.workspaceId, id, domain],
        );
      }
      return { ...install, id };
    });
  }

  async getInstallation(workspaceId: string, installationId: string): Promise<Installation | null> {
    const { rows } = await this.pool.query<{ properties: Record<string, unknown> }>(
      `SELECT properties FROM nodes
       WHERE id = $1 AND workspace_id = $2 AND type = 'PackageInstallation' AND deleted IS NULL`,
      [installationId, workspaceId],
    );
    const r = rows[0];
    if (!r) return null;
    return {
      id: installationId,
      workspaceId,
      packageId: String(r.properties['packageId'] ?? ''),
      contributedDomains: (r.properties['contributedDomains'] as string[]) ?? [],
    };
  }

  async removeInstallation(workspaceId: string, installationId: string): Promise<string[]> {
    return withTransaction(this.pool, async (client) => {
      const grants = await client.query<{ domain: string }>(
        `SELECT domain FROM package_install_grants WHERE workspace_id = $1 AND installation_id = $2`,
        [workspaceId, installationId],
      );
      await client.query(`DELETE FROM package_install_grants WHERE workspace_id = $1 AND installation_id = $2`, [
        workspaceId,
        installationId,
      ]);
      // Soft-delete the install node (Art. V — uninstall is a state change, not a history wipe).
      await client.query(`UPDATE nodes SET deleted = now() WHERE id = $1 AND workspace_id = $2`, [installationId, workspaceId]);
      return grants.rows.map((g) => g.domain);
    });
  }

  async effectiveEgress(workspaceId: string): Promise<string[]> {
    const { rows } = await this.pool.query<{ domain: string }>(
      `SELECT DISTINCT g.domain FROM package_install_grants g
       JOIN nodes n ON n.id = g.installation_id
       WHERE g.workspace_id = $1 AND n.deleted IS NULL ORDER BY g.domain`,
      [workspaceId],
    );
    return rows.map((r) => r.domain);
  }
}
