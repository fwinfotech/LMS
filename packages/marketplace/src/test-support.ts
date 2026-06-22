import { ConflictError } from '@repo/novaflow-shared-kernel';

import type { Installation, MarketplaceStore, StoredPackage } from './install-service';

/** An in-memory MarketplaceStore for unit/invariant tests. */
export class MemoryMarketplaceStore implements MarketplaceStore {
  private packages = new Map<string, StoredPackage>();
  private installations = new Map<string, Installation>();
  private seq = 0;

  async savePackage(pkg: Omit<StoredPackage, 'id'>): Promise<StoredPackage> {
    if (await this.versionExists(pkg.workspaceId, pkg.manifest.publisher, pkg.manifest.name, pkg.manifest.version)) {
      throw new ConflictError('version exists');
    }
    const id = `pkg_${++this.seq}`;
    const stored: StoredPackage = { ...pkg, id };
    this.packages.set(id, stored);
    return stored;
  }

  async getPackage(workspaceId: string, packageId: string): Promise<StoredPackage | null> {
    const p = this.packages.get(packageId);
    return p && p.workspaceId === workspaceId ? p : null;
  }

  async versionExists(workspaceId: string, publisher: string, name: string, version: string): Promise<boolean> {
    for (const p of this.packages.values()) {
      if (
        p.workspaceId === workspaceId &&
        p.manifest.publisher === publisher &&
        p.manifest.name === name &&
        p.manifest.version === version
      ) {
        return true;
      }
    }
    return false;
  }

  async saveInstallation(install: Omit<Installation, 'id'>): Promise<Installation> {
    const id = `inst_${++this.seq}`;
    const stored: Installation = { ...install, id };
    this.installations.set(id, stored);
    return stored;
  }

  async getInstallation(workspaceId: string, installationId: string): Promise<Installation | null> {
    const i = this.installations.get(installationId);
    return i && i.workspaceId === workspaceId ? i : null;
  }

  async removeInstallation(workspaceId: string, installationId: string): Promise<string[]> {
    const i = this.installations.get(installationId);
    if (!i || i.workspaceId !== workspaceId) return [];
    this.installations.delete(installationId);
    return i.contributedDomains;
  }

  async effectiveEgress(workspaceId: string): Promise<string[]> {
    const domains = new Set<string>();
    for (const i of this.installations.values()) {
      if (i.workspaceId === workspaceId) i.contributedDomains.forEach((d) => domains.add(d));
    }
    return [...domains];
  }
}
