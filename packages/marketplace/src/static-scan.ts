import { isAllowedPermission, type PackageManifest } from './manifest';

/**
 * 060 T077 — the static scanner (US6; FR-040). Scans a package for a disallowed capability or an
 * UNDECLARED egress host, returning a machine-readable gate failure reason. The gate is "signed AND
 * scanned before installable"; this is the scan half. Conservative: any egress host literal that
 * appears in the code but is not in the manifest's declaredEgress fails the gate (declared egress is
 * the ceiling — a package may not reach a host it did not declare).
 */

export interface ScanResult {
  ok: boolean;
  /** Machine-readable failure reason when ok=false. */
  reason?: string;
  details?: Record<string, unknown>;
}

// Extracts http(s) hostnames referenced as literals in the package code.
const URL_RE = /https?:\/\/([a-z0-9.-]+)/gi;

export function staticScan(manifest: PackageManifest): ScanResult {
  // 1) Every requested permission must be on the allow-list.
  for (const perm of manifest.permissions) {
    if (!isAllowedPermission(perm)) {
      return { ok: false, reason: 'DISALLOWED_CAPABILITY', details: { permission: perm } };
    }
  }

  // 2) No undeclared egress: any host the code references must be in declaredEgress.
  const declared = new Set(manifest.declaredEgress);
  const referenced = new Set<string>();
  for (const match of manifest.code.matchAll(URL_RE)) {
    if (match[1]) referenced.add(match[1].toLowerCase());
  }
  for (const host of referenced) {
    if (!declared.has(host)) {
      return { ok: false, reason: 'UNDECLARED_EGRESS', details: { host } };
    }
  }

  // 3) Refuse obvious host-escape attempts (require/process/child_process/eval reach beyond the sandbox).
  const FORBIDDEN_TOKENS = ['require(', 'process.', 'child_process', 'globalThis.process', 'import('];
  for (const token of FORBIDDEN_TOKENS) {
    if (manifest.code.includes(token)) {
      return { ok: false, reason: 'DISALLOWED_CAPABILITY', details: { token } };
    }
  }

  return { ok: true };
}
