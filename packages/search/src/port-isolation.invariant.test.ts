/**
 * STRUCTURAL INVARIANT — **port isolation** (Principle X, FR-004, SC-008).
 *
 * Routes, the NovaQL planner, and ALL web client code must depend only on the `@repo/search`
 * port + service barrel — never on a concrete adapter module (`pg-adapter` / `in-memory-adapter`)
 * via a deep import. This guarantees a diff that swaps the active adapter cannot touch those layers,
 * so Meilisearch/pgvector can be added later behind the same port. We assert it statically by
 * scanning the source for forbidden deep-path import specifiers.
 *
 * NOTE: the NestJS composition root (the discovery module) DOES instantiate the one production adapter
 * (`PgSearchAdapter`), but it imports it from the package BARREL (`@repo/search`), not from a
 * deep `@repo/search/.../pg-adapter` path — that is the allowed single wiring point. The check
 * below forbids deep-path adapter imports, which is what would couple a layer to a concrete adapter.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(HERE, '../../..');

/** Forbidden: any import whose specifier reaches a concrete adapter module via a path segment. */
const FORBIDDEN = [/['"][^'"]*\/(?:pg-adapter|in-memory-adapter)['"]/, /@novaflow\/search\/src\//];

function readIfExists(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

function walkTs(dir: string): string[] {
  const out: string[] = [];
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry === 'node_modules' || entry === 'dist') continue;
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...walkTs(full));
    } else if (/\.tsx?$/.test(entry) && !/\.test\.tsx?$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

function offendingImports(source: string): string[] {
  return source
    .split('\n')
    .filter((line) => /\bimport\b|\brequire\(/.test(line))
    .filter((line) => FORBIDDEN.some((re) => re.test(line)));
}

describe('INVARIANT port-isolation', () => {
  it('the NestJS search composition root imports only the @repo/search barrel, never a concrete adapter path', () => {
    // The single production wiring point: the discovery module instantiates PgSearchAdapter from the
    // @repo/search barrel (it replaced the retired Fastify sync-server's routes.ts as the composition root).
    const path = join(REPO_ROOT, 'apps/api/src/modules/workspace/discovery/workspace-discovery.module.ts');
    const src = readIfExists(path);
    expect(src, `expected ${path} to exist`).not.toBeNull();
    expect(offendingImports(src!)).toEqual([]);
    // sanity: it really does reference the search service through the barrel.
    expect(src!).toContain("from '@repo/search'");
  });

  it('the NovaQL planner never imports a concrete search adapter', () => {
    const path = join(REPO_ROOT, 'packages/novaql/src/planner.ts');
    const src = readIfExists(path);
    expect(src, `expected ${path} to exist`).not.toBeNull();
    expect(offendingImports(src!)).toEqual([]);
  });

  it('no web client source imports a concrete search adapter', () => {
    const webSrc = join(REPO_ROOT, 'apps/web/src');
    const files = walkTs(webSrc);
    expect(files.length).toBeGreaterThan(0);
    const offenders = files
      .map((f) => ({ f, lines: offendingImports(readFileSync(f, 'utf8')) }))
      .filter((r) => r.lines.length > 0);
    expect(offenders).toEqual([]);
  });
});
