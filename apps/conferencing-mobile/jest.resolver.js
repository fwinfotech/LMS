/**
 * Custom Jest resolver for the monorepo.
 *
 * The workspace packages (@repo/conferencing-domain, @repo/conferencing-api-client) are authored as ESM
 * TypeScript that imports siblings with an explicit `.js` extension (NodeNext
 * style, e.g. `import { x } from './correlation.js'`). When Jest maps the
 * package entry to its TypeScript `src` (see jest.config.js moduleNameMapper),
 * those `.js` specifiers must fall back to the real `.ts` source. The default
 * resolver does not try `.ts` for an explicit `.js` request, so we strip the
 * extension and let Jest's normal extension search (`.ts`/`.tsx`/`.js`) find it.
 *
 * @param {string} request
 * @param {import('jest-resolve').ResolverOptions} options
 * @returns {string}
 */
module.exports = (request, options) => {
  const { defaultResolver } = options;
  if (request.startsWith('.') && request.endsWith('.js')) {
    try {
      return defaultResolver(request.slice(0, -3), options);
    } catch {
      // Fall through to the default behaviour below for genuine .js files.
    }
  }
  return defaultResolver(request, options);
};
