module.exports = {
  presets: ['@react-native/babel-preset'],
  // Mobile fold-in (M3): the folded conferencing screens pull zod v4, which ships
  // `export * as ns from '...'` namespace re-exports. The RN preset's commonjs transform asserts on
  // those unless this plugin lowers them first; enabling it applies to every transformed module
  // (app + the workspace/zod deps Metro bundles). Mirrors apps/conferencing-mobile's babel config.
  plugins: ['@babel/plugin-transform-export-namespace-from'],
};
