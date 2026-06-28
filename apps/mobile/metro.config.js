const path = require('node:path');
const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');

// Metro monorepo config (frontend-stack.md §3): watch the workspace root + hoisted node_modules.
const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');

// Mobile fold-in (M3): map bare fold-in specifiers to the sibling apps' barrels so apps/mobile mounts
// their RN screens. tsc resolves these via ambient shims (src/*-foldin.d.ts) — so apps/mobile's tsc
// never compiles the sibling source — while Metro bundles the real files here.
const FOLDINS = {
  'conferencing-mobile-foldin': path.resolve(
    workspaceRoot,
    'apps/conferencing-mobile/src/foldin.tsx',
  ),
};

module.exports = mergeConfig(getDefaultConfig(projectRoot), {
  watchFolders: [workspaceRoot],
  resolver: {
    nodeModulesPaths: [
      path.resolve(projectRoot, 'node_modules'),
      path.resolve(workspaceRoot, 'node_modules'),
    ],
    resolveRequest: (context, moduleName, platform) => {
      const foldin = FOLDINS[moduleName];
      if (foldin !== undefined) {
        return { type: 'sourceFile', filePath: foldin };
      }
      // Mobile fold-in (M3) dedup: the folded conferencing screens must share THIS app's single
      // react / react-native instance. pnpm keeps two react-native@0.86.0 instances (host vs
      // conferencing peer-dep hashes); two RN copies in one bundle break the native view-config
      // registry (e.g. RCTSinglelineTextInputView "must be a function"). Resolve react/react-native
      // (+ the shared native UI libs) from apps/mobile by rooting resolution at this app — Metro keeps
      // its platform-extension handling, unlike a raw require.resolve.
      if (
        /^(react|react-native|react-native-screens|react-native-safe-area-context)(\/|$)/.test(
          moduleName,
        )
      ) {
        return context.resolveRequest(
          { ...context, originModulePath: path.join(projectRoot, 'index.js') },
          moduleName,
          platform,
        );
      }
      return context.resolveRequest(context, moduleName, platform);
    },
  },
});
