import { ValidationFailedError } from '@repo/shared-kernel';

/** The content standard a package conforms to, derived from its manifest (052, FR-001/002). */
export const PACKAGE_STANDARDS = ['scorm_12', 'scorm_2004', 'xapi'] as const;
export type PackageStandard = (typeof PACKAGE_STANDARDS)[number];

export const isPackageStandard = (v: string): v is PackageStandard =>
  (PACKAGE_STANDARDS as readonly string[]).includes(v);

/**
 * Derive the standard from a parsed manifest signal. Gates which runtime/derivation path applies:
 * SCORM packages use the cmi-commit path, xAPI uses the statement-ingest path. Unsupported → reject
 * (fail-closed, FR-003).
 */
export const deriveStandard = (signal: {
  manifestKind: 'imsmanifest' | 'tincan';
  schemaVersion?: string | null;
}): PackageStandard => {
  if (signal.manifestKind === 'tincan') return 'xapi';
  const v = (signal.schemaVersion ?? '').toLowerCase();
  // CAM schema version strings: "1.2" (SCORM 1.2), "2004"/"cam 1.3" (SCORM 2004).
  if (v.includes('2004') || v.includes('1.3')) return 'scorm_2004';
  if (v.includes('1.2')) return 'scorm_12';
  throw new ValidationFailedError('unsupported SCORM schema version', [
    { field: 'standard', message: 'unsupported_standard' },
  ]);
};

/** True when this standard's run-time data is delivered via SCORM cmi commits (vs. xAPI statements). */
export const usesScormRuntime = (s: PackageStandard): boolean =>
  s === 'scorm_12' || s === 'scorm_2004';
