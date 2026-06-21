/**
 * Minimal ambient typing for the build-time env access in app-config.ts.
 *
 * React Native does NOT ship the full Node `process`, but Metro/babel inlines
 * `process.env.<KEY>` string literals at build time, so we declare only that
 * narrow shape rather than pulling in `@types/node` (which would assert Node
 * globals that don't exist in the RN runtime).
 */
declare const process: {
  env: Record<string, string | undefined>;
};
