/**
 * ESM extensionless-resolve hook (apps/api ESM build). tsc emits the API's own relative imports
 * extensionless (`import './foo'`), but Node's ESM loader requires explicit extensions. This hook
 * reinstates the resolution Node's removed `--experimental-specifier-resolution=node` provided: for a
 * relative, extensionless specifier, retry as `<spec>.js` then `<spec>/index.js`. Bare specifiers
 * (the @repo/* ESM packages, npm deps) are untouched — they resolve via their package exports.
 *
 * Why this instead of NodeNext + `.js` everywhere: the API has ~6.9k relative imports, and emitting
 * decorator metadata for NestJS DI requires tsc (esbuild/tsx drop it) — so tsc ESM emit + this thin
 * hook is the low-risk path (no 6.9k-import codemod, metadata intact).
 */
export async function resolve(specifier, context, nextResolve) {
  if (
    (specifier.startsWith('./') || specifier.startsWith('../')) &&
    !/\.(mjs|cjs|jsx?|json|node)$/.test(specifier)
  ) {
    for (const candidate of [`${specifier}.js`, `${specifier}/index.js`]) {
      try {
        return await nextResolve(candidate, context);
      } catch {
        // try the next candidate
      }
    }
  }
  return nextResolve(specifier, context);
}
