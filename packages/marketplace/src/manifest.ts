import { ValidationFailedError } from '@repo/novaflow-shared-kernel';

/**
 * 060 T076 — the package manifest (US6). Declares the publisher identity, requested permissions, the
 * declared egress domains (the ceiling), and an IMMUTABLE version. Validated at the boundary so a
 * malformed manifest is a typed VALIDATION_FAILED, never a 500.
 */
export interface PackageManifest {
  name: string;
  version: string;
  publisher: string;
  /** Declared capability permissions the package requests (scanned against an allow-list). */
  permissions: string[];
  /** Declared egress domains — the ceiling, intersected with the admin allow-list on install. */
  declaredEgress: string[];
  /** The package's entry code (a function body string run in the sandbox). */
  code: string;
}

const ALLOWED_PERMISSIONS = new Set(['read:nodes', 'write:nodes', 'egress', 'read:events']);

/** Validate a raw manifest object into a typed PackageManifest (boundary validation, Art. X). */
export function parseManifest(raw: unknown): PackageManifest {
  if (typeof raw !== 'object' || raw === null) {
    throw new ValidationFailedError('manifest must be an object');
  }
  const m = raw as Record<string, unknown>;
  const str = (key: string): string => {
    const v = m[key];
    if (typeof v !== 'string' || v.trim() === '') {
      throw new ValidationFailedError(`manifest.${key} is required`, { key });
    }
    return v;
  };
  const strArray = (key: string): string[] => {
    const v = m[key];
    if (!Array.isArray(v) || v.some((x) => typeof x !== 'string')) {
      throw new ValidationFailedError(`manifest.${key} must be a string array`, { key });
    }
    return v as string[];
  };
  return {
    name: str('name'),
    version: str('version'),
    publisher: str('publisher'),
    permissions: strArray('permissions'),
    declaredEgress: strArray('declaredEgress'),
    code: str('code'),
  };
}

/** The set of capability permissions the registry recognizes (used by the static scan). */
export function isAllowedPermission(permission: string): boolean {
  return ALLOWED_PERMISSIONS.has(permission);
}
