import { ConflictError, NotFoundError, SignatureInvalidError } from '@repo/novaflow-shared-kernel';

import type { PackageManifest } from './manifest';
import { verifyPackage } from './signing';
import { type ScanResult, staticScan } from './static-scan';

/**
 * 060 T078 — the install service (US6). Enforces the marketplace gate and the egress-grant lifecycle:
 *  - a package is installable only when cryptographically SIGNED AND it PASSED a static scan (FR-037);
 *    the signature is re-verified AT INSTALL so a payload tampered after signing fails (FR-038, SC-012);
 *  - on install, the workspace's EgressPolicy.allowedDomains is extended by exactly declared ∩ admin
 *    (the ceiling — FR-039); on uninstall, exactly those contributed grants are removed (no orphan,
 *    FR-042, SC-012);
 *  - a published, signed version is IMMUTABLE — re-publishing a fixed version is rejected (FR-043);
 *  - install/uninstall/gate-failure are auditable (FR-047, wired by the route).
 *
 * Persistence is injected as the {@link MarketplaceStore} port (Art. X); the pg adapter lives in the
 * sync-server composition root so this package pulls in no `pg`.
 */

export interface StoredPackage {
  id: string;
  workspaceId: string;
  manifest: PackageManifest;
  bytes: Uint8Array;
  signature: string;
  publicKey: string;
  scanReason: string | null;
  scanOk: boolean;
}

export interface Installation {
  id: string;
  workspaceId: string;
  packageId: string;
  contributedDomains: string[];
}

export interface MarketplaceStore {
  /** Persist a submitted+scanned package. Throws CONFLICT if (publisher,name,version) already exists. */
  savePackage(pkg: Omit<StoredPackage, 'id'>): Promise<StoredPackage>;
  getPackage(workspaceId: string, packageId: string): Promise<StoredPackage | null>;
  /** True when a (publisher, name, version) is already published (immutability check, FR-043). */
  versionExists(workspaceId: string, publisher: string, name: string, version: string): Promise<boolean>;
  /** Record an installation + its contributed egress domains. */
  saveInstallation(install: Omit<Installation, 'id'>): Promise<Installation>;
  getInstallation(workspaceId: string, installationId: string): Promise<Installation | null>;
  removeInstallation(workspaceId: string, installationId: string): Promise<string[]>;
  /** The workspace's effective egress allow-list (union of all install grants ∩ admin). */
  effectiveEgress(workspaceId: string): Promise<string[]>;
}

export interface InstallServiceDeps {
  store: MarketplaceStore;
  /** The admin egress allow-list the declared egress is intersected with (the ceiling cap). */
  adminAllowlist: readonly string[];
}

export class InstallService {
  constructor(private readonly deps: InstallServiceDeps) {}

  /**
   * Submit a package: validate the gate inputs, run the static scan, verify the signature, and persist.
   * A version already published is rejected as a CONFLICT (immutability, FR-043). The scan result is
   * stored so the listing shows the unmet gate; an unsigned/scan-failing package is NOT installable.
   */
  async submit(input: {
    workspaceId: string;
    manifest: PackageManifest;
    bytes: Uint8Array;
    signature: string;
    publicKey: string;
  }): Promise<{ pkg: StoredPackage; scan: ScanResult; signed: boolean }> {
    if (await this.deps.store.versionExists(input.workspaceId, input.manifest.publisher, input.manifest.name, input.manifest.version)) {
      throw new ConflictError('package version already published (immutable)', {
        publisher: input.manifest.publisher,
        name: input.manifest.name,
        version: input.manifest.version,
      });
    }
    const scan = staticScan(input.manifest);
    const signed = verifyPackage(input.bytes, input.signature, input.publicKey);
    const pkg = await this.deps.store.savePackage({
      workspaceId: input.workspaceId,
      manifest: input.manifest,
      bytes: input.bytes,
      signature: input.signature,
      publicKey: input.publicKey,
      scanOk: scan.ok,
      scanReason: scan.reason ?? null,
    });
    return { pkg, scan, signed };
  }

  /** A package is installable only when signed AND scanned-clean (FR-037). */
  isInstallable(pkg: StoredPackage): boolean {
    return pkg.scanOk && verifyPackage(pkg.bytes, pkg.signature, pkg.publicKey);
  }

  /**
   * Install a package into a workspace: re-verify the gate (signed AND scanned), then extend the
   * workspace egress allow-list by exactly declared ∩ admin (FR-039). Returns the installation with
   * its contributed domains. The caller has already enforced the plan install-allowance entitlement
   * (US2) before calling this.
   */
  async install(workspaceId: string, packageId: string): Promise<Installation> {
    const pkg = await this.deps.store.getPackage(workspaceId, packageId);
    if (!pkg) throw new NotFoundError('package not found', { packageId });
    if (!pkg.scanOk) {
      throw new SignatureInvalidError('package failed the static scan gate', { reason: pkg.scanReason });
    }
    if (!verifyPackage(pkg.bytes, pkg.signature, pkg.publicKey)) {
      // Tampered-after-sign or unsigned → never installable (FR-038, SC-012).
      throw new SignatureInvalidError('package signature does not verify', { packageId });
    }
    // The ceiling: declared egress intersected with the admin allow-list (FR-039).
    const admin = new Set(this.deps.adminAllowlist);
    const contributed = [...new Set(pkg.manifest.declaredEgress.filter((d) => admin.has(d)))];
    return this.deps.store.saveInstallation({ workspaceId, packageId, contributedDomains: contributed });
  }

  /**
   * Uninstall a package: remove exactly its contributed egress grants from the workspace allow-list
   * (no orphan, FR-042). Returns the removed domains.
   */
  async uninstall(workspaceId: string, installationId: string): Promise<string[]> {
    const install = await this.deps.store.getInstallation(workspaceId, installationId);
    if (!install) throw new NotFoundError('installation not found', { installationId });
    return this.deps.store.removeInstallation(workspaceId, installationId);
  }

  /** The workspace's effective egress allow-list after all installs (∩ admin). */
  async effectiveEgress(workspaceId: string): Promise<string[]> {
    return this.deps.store.effectiveEgress(workspaceId);
  }
}
