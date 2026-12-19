const path = require('node:path');
const { getDefaultConfig, mergeConfig } = require('@react-native/metro-config');

// Metro monorepo config (frontend-stack.md §3): watch the workspace root + hoisted node_modules.
const projectRoot = __dirname;
const workspaceRoot = path.resolve(projectRoot, '../..');

module.exports = mergeConfig(getDefaultConfig(projectRoot), {
  watchFolders: [workspaceRoot],
  resolver: {
    nodeModulesPaths: [
      path.resolve(projectRoot, 'node_modules'),
      path.resolve(workspaceRoot, 'node_modules'),
    ],
  },
});
