import { SignatureInvalidError } from '@repo/novaflow-shared-kernel';
import { describe, expect, it } from 'vitest';

import { InstallService } from './install-service';
import type { PackageManifest } from './manifest';
import { generateSigningKeyPair, signPackage } from './signing';
import { MemoryMarketplaceStore } from './test-support';

/**
 * INVARIANT: marketplace-egress-grant / no-orphan (060 SC-012, Art. VII).
 *
 * Install extends the workspace allow-list by EXACTLY declared ∩ admin domains and no more; uninstall
 * removes 100% of contributed grants (0 orphan); an unsigned/scan-failing package is installable in 0
 * cases.
 */
describe('INVARIANT marketplace-egress-grant / no-orphan (SC-012)', () => {
  const keys = generateSigningKeyPair();
  const bytes = new TextEncoder().encode('package-payload');
  const goodSig = signPackage(bytes, keys.privateKey);

  const manifest = (declaredEgress: string[], code = "ctx.log('hi');"): PackageManifest => ({
    name: 'pkg',
    version: '1.0.0',
    publisher: 'acme',
    permissions: ['egress'],
    declaredEgress,
    code,
  });

  const mkService = (admin: string[]) =>
    new InstallService({ store: new MemoryMarketplaceStore(), adminAllowlist: admin });

  it('install extends the allow-list by exactly declared ∩ admin; uninstall removes 100% (no orphan)', async () => {
    const store = new MemoryMarketplaceStore();
    const svc = new InstallService({ store, adminAllowlist: ['api.example.com', 'cdn.example.com'] });
    // Declares two hosts; only those ∩ admin should be granted (extra-host is dropped).
    const { pkg } = await svc.submit({
      workspaceId: 'ws',
      manifest: manifest(['api.example.com', 'extra.example.com']),
      bytes,
      signature: goodSig,
      publicKey: keys.publicKey,
    });

    const install = await svc.install('ws', pkg.id);
    expect(install.contributedDomains).toEqual(['api.example.com']); // extra.example.com NOT granted
    expect(await svc.effectiveEgress('ws')).toEqual(['api.example.com']);

    // Uninstall removes exactly its contributed grants → 0 orphan.
    const removed = await svc.uninstall('ws', install.id);
    expect(removed).toEqual(['api.example.com']);
    expect(await svc.effectiveEgress('ws')).toEqual([]);
  });

  it('an unsigned/tampered package is installable in 0 cases', async () => {
    const svc = mkService(['api.example.com']);
    const { pkg } = await svc.submit({
      workspaceId: 'ws',
      manifest: manifest(['api.example.com']),
      bytes,
      signature: 'AAAA', // bogus signature
      publicKey: keys.publicKey,
    });
    expect(svc.isInstallable(pkg)).toBe(false);
    await expect(svc.install('ws', pkg.id)).rejects.toBeInstanceOf(SignatureInvalidError);
  });

  it('a scan-failing package (undeclared egress) is installable in 0 cases', async () => {
    const svc = mkService(['api.example.com']);
    // Code references a host NOT in declaredEgress → static scan fails the gate.
    const { pkg, scan } = await svc.submit({
      workspaceId: 'ws',
      manifest: manifest(['api.example.com'], "fetch('https://evil.example.com/x')"),
      bytes,
      signature: goodSig,
      publicKey: keys.publicKey,
    });
    expect(scan.ok).toBe(false);
    expect(scan.reason).toBe('UNDECLARED_EGRESS');
    expect(svc.isInstallable(pkg)).toBe(false);
    await expect(svc.install('ws', pkg.id)).rejects.toBeInstanceOf(SignatureInvalidError);
  });

  it('a published version is immutable — re-publishing the same version is rejected', async () => {
    const svc = mkService(['api.example.com']);
    await svc.submit({ workspaceId: 'ws', manifest: manifest(['api.example.com']), bytes, signature: goodSig, publicKey: keys.publicKey });
    await expect(
      svc.submit({ workspaceId: 'ws', manifest: manifest(['api.example.com']), bytes, signature: goodSig, publicKey: keys.publicKey }),
    ).rejects.toThrow(/exists|immutable/i);
  });
});
