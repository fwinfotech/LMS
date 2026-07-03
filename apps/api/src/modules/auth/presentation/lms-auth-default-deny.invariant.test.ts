import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

/**
 * INV(096) — LMS default-deny. Every LMS controller must require authentication
 * (`@UseGuards(JwtAuthGuard)`) or be explicitly declared `@Public()`. This converts the "forgot the
 * guard → the route is silently public" failure that left the entire tenant-admin surface
 * (`OrganizationsController`) callable unauthenticated (review C1) into a red gate: add a new LMS
 * controller without a guard and this test fails until you either guard it or mark it `@Public()` on
 * purpose.
 *
 * Scope: the LMS surface only. The folded products (conferencing / workspace / novaflow) register their
 * own global auth chains and are excluded.
 *
 * Granularity: this is a FILE-level check — it catches a controller that shipped with no auth
 * consideration at all (the exact C1 failure: `OrganizationsController` had no class guard, no method
 * guard, and no `@Public`). It intentionally passes a *mixed* controller such as `auth.controller.ts`,
 * which correctly leaves login/register public while guarding other routes per-method. Route-level
 * default-deny (so a single new unguarded route on a mixed controller also fails closed) is the job of
 * the planned global default-deny LMS auth guard that consumes `@Public()` at runtime — a follow-up to
 * this slice.
 */
function modulesRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  while (dir !== dirname(dir) && !dir.endsWith(`${sep}modules`)) dir = dirname(dir);
  return dir;
}

function controllerFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    if (statSync(p).isDirectory()) out.push(...controllerFiles(p));
    else if (entry.endsWith('.controller.ts')) out.push(p);
  }
  return out;
}

const FOLDED = /[/\\](conferencing|workspace|novaflow)[/\\]/;
const root = modulesRoot();
const lmsControllers = controllerFiles(root).filter((f) => !FOLDED.test(f));

describe('INV(096): every LMS controller is authenticated or explicitly @Public', () => {
  it('discovers the LMS controller surface', () => {
    expect(lmsControllers.length).toBeGreaterThan(40);
  });

  for (const file of lmsControllers) {
    const rel = relative(root, file);
    it(rel, () => {
      const src = readFileSync(file, 'utf8');
      const guarded = /@UseGuards\([^)]*JwtAuthGuard/.test(src);
      const isPublic = /@Public\(\s*\)/.test(src);
      expect(
        guarded || isPublic,
        `${rel} must be @UseGuards(JwtAuthGuard) or, if deliberately public, @Public() — an unguarded LMS controller is silently public (C1)`,
      ).toBe(true);
    });
  }
});
