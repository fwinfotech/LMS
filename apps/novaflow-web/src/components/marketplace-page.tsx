import { isApiError, type MarketplacePackage } from '@repo/novaflow-api-client';
import { useState } from 'react';

import { useInstallPackage, usePackages } from '../hooks/use-billing';
import { button, theme } from '../theme';

/**
 * 060 T081 — marketplace page (US6). Browse packages with publisher/permissions/declared-egress and
 * signature/scan status; install/uninstall. Install is entitlement-gated server-side (an over-allowance
 * install surfaces a typed LIMIT_REACHED banner; an unsigned/scan-failing one is not installable).
 */
export function MarketplacePage() {
  const packages = usePackages();
  const install = useInstallPackage();
  const [error, setError] = useState<string | null>(null);
  const [installed, setInstalled] = useState<string | null>(null);

  const onInstall = (pkg: MarketplacePackage) => {
    setError(null);
    install.mutate(pkg.id, {
      onSuccess: (r) => setInstalled(`Installed; egress now: ${r.effectiveEgress.join(', ') || '(none)'}`),
      onError: (err) => setError(isApiError(err) ? `${err.code}: ${err.message}` : 'Install failed'),
    });
  };

  return (
    <div style={{ padding: 16, maxWidth: 760 }}>
      <h1>Marketplace</h1>
      {error && <div role="alert" style={{ color: theme.danger, marginBottom: 12 }}>{error}</div>}
      {installed && <div role="status" style={{ color: theme.success, marginBottom: 12 }}>{installed}</div>}
      {packages.error && <div role="alert" style={{ color: theme.danger }}>Failed to load packages.</div>}
      {packages.data && packages.data.length === 0 && <p style={{ color: theme.muted }}>No packages published yet.</p>}
      <ul style={{ listStyle: 'none', padding: 0 }}>
        {(packages.data ?? []).map((pkg) => (
          <li key={pkg.id} style={{ border: `1px solid ${theme.border}`, padding: 8, marginBottom: 8 }}>
            <div><strong>{pkg.name}</strong> v{pkg.version} — {pkg.publisher}</div>
            <div style={{ color: theme.muted, fontSize: 12 }}>
              permissions: {pkg.permissions.join(', ')} · egress: {pkg.declaredEgress.join(', ')}
            </div>
            <div style={{ fontSize: 12 }}>
              signature/scan: {pkg.scanOk ? '✓ scanned' : `✗ ${pkg.scanReason ?? 'scan failed'}`} ·{' '}
              {pkg.installable ? '✓ installable' : '✗ gate unmet'}
            </div>
            <button style={{ ...button, marginTop: 4 }} disabled={!pkg.installable} onClick={() => onInstall(pkg)}>Install</button>
          </li>
        ))}
      </ul>
    </div>
  );
}
