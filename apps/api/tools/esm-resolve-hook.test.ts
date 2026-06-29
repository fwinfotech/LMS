import { describe, expect, it, vi } from 'vitest';

import { resolve } from './esm-resolve-hook.mjs';

/**
 * The ESM extensionless-resolve hook is production-boot-critical (it lets `node dist/main.js` resolve the
 * API's ~6.9k extensionless relative imports) but was untested (review). This pins its behavior: a
 * relative extensionless import retries `<spec>.js` then `<spec>/index.js`; anything with an extension or
 * a bare specifier passes straight through to the default resolver.
 */
const ctx = { parentURL: 'file:///app/dist/main.js', conditions: ['node', 'import'] };

/** A nextResolve that "resolves" only the specifiers in `exists`, else throws like Node's loader. */
const nextResolveFor = (exists: Set<string>) =>
  vi.fn(async (spec: string) => {
    if (exists.has(spec)) return { url: `file:///resolved/${spec}`, shortCircuit: true };
    throw new Error(`ERR_MODULE_NOT_FOUND: ${spec}`);
  });

describe('ESM extensionless-resolve hook (apps/api boot loader)', () => {
  it('resolves a relative extensionless import as <spec>.js', async () => {
    const next = nextResolveFor(new Set(['./foo.js']));
    const r = await resolve('./foo', ctx, next);
    expect(r.url).toBe('file:///resolved/./foo.js');
  });

  it('falls back to <spec>/index.js when <spec>.js does not exist', async () => {
    const next = nextResolveFor(new Set(['../bar/index.js']));
    const r = await resolve('../bar', ctx, next);
    expect(r.url).toBe('file:///resolved/../bar/index.js');
  });

  it('passes a specifier that already has an extension straight through', async () => {
    const next = nextResolveFor(new Set(['./x.js']));
    await resolve('./x.js', ctx, next);
    expect(next).toHaveBeenCalledWith('./x.js', ctx); // NOT './x.js.js'
  });

  it('leaves bare specifiers (npm / @repo packages) untouched', async () => {
    const next = nextResolveFor(new Set(['@repo/database', 'express']));
    await resolve('@repo/database', ctx, next);
    expect(next).toHaveBeenCalledWith('@repo/database', ctx);
  });

  it('does not rewrite .json / .node relative specifiers', async () => {
    const next = nextResolveFor(new Set(['../data.json']));
    await resolve('../data.json', ctx, next);
    expect(next).toHaveBeenCalledWith('../data.json', ctx);
  });
});
