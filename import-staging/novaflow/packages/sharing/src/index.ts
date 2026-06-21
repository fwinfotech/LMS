// Browser-safe barrel for @novaflow/sharing (Art. X). MUST NOT import `pg` — server-only persistence
// lives behind the `@novaflow/sharing/pg` subpath (pg.ts), never re-exported here.
export {
  applyScope,
  filterEdges,
  type ScopeSet,
  scopeOf,
} from './enforce';
export { IntakeClosedError, OutOfScopeError, ShareResolveError, type ShareResolveReason } from './errors';
export {
  DEFAULT_MAX_STRING_LENGTH,
  type IntakeFieldDef,
  type IntakeFieldType,
  type IntakeFormDef,
  MAX_SUBMISSION_FIELDS,
  parseFormDef,
  validateAndMapSubmission,
} from './intake-form';
export { type ResolvedShare, resolveShareRow } from './resolver';
export {
  buildShareScopeIds,
  isShareKind,
  type Share,
  SHARE_KINDS,
  type ShareKind,
  type ShareScopeRef,
} from './share';
export { generateToken, TOKEN_BYTES, tokensEqual } from './token';
