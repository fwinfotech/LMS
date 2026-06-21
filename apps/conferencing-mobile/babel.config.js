module.exports = {
  presets: ['@react-native/babel-preset'],
  // zod v4 (a @repo/conferencing-domain dependency) ships `export * as ns from '...'`
  // namespace re-exports. The RN preset's commonjs transform asserts on those
  // unless this plugin lowers them first; enabling it here applies to every
  // transformed module (app + the workspace/zod deps Metro bundles).
  plugins: ['@babel/plugin-transform-export-namespace-from'],
};
