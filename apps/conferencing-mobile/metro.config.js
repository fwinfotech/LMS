const path = require('node:path');
const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');

/**
 * Metro config for a bare React Native app inside the pnpm monorepo.
 *
 * Monorepo strategy (recorded decision): KEEP pnpm's default isolated/symlinked
 * node-linker. Changing it to `hoisted` re-lays-out node_modules for ALL seven
 * workspace packages and is high-risk for the 4 existing packages. Instead we
 * teach Metro about the monorepo, the lower-risk route:
 *
 *   1. `watchFolders` includes the repo root so Metro watches & resolves the
 *      workspace packages (@repo/conferencing-api-client, @repo/conferencing-domain) plus the hoisted
 *      root node_modules.
 *   2. `nodeModulesPaths` lists the app-local node_modules first, then the root
 *      node_modules — so a dependency present in either is resolved.
 *   3. `unstable_enableSymlinks` + `unstable_enablePackageExports` let modern
 *      Metro (0.86) follow pnpm's symlinks and honour each package's `exports`
 *      map. The workspace packages expose their built `dist` via `exports`;
 *      `pnpm -r build` builds them (topologically) before @repo/conferencing-mobile, so the
 *      bundle resolves the same artifacts a real published consumer would.
 *
 * @type {import('@react-native/metro-config').MetroConfig}
 */
const projectRoot = __dirname;
const monorepoRoot = path.resolve(projectRoot, '..', '..');

const config = {
  projectRoot,
  watchFolders: [monorepoRoot],
  resolver: {
    nodeModulesPaths: [
      path.resolve(projectRoot, 'node_modules'),
      path.resolve(monorepoRoot, 'node_modules'),
    ],
    unstable_enableSymlinks: true,
    unstable_enablePackageExports: true,
  },
};

module.exports = mergeConfig(getDefaultConfig(projectRoot), config);
