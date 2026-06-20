/**
 * Shared view logic for the mobile shell (045 US1, FR-030). The filter model, collection set, and the
 * cross-block SelectionModel live in @novaflow/view-blocks and are re-exported here so mobile reuses the
 * EXACT same query-building + selection logic as web — no per-platform duplication. The full RN filter
 * UI may land incrementally; this is the shared substrate it consumes.
 */
export {
  addPredicate,
  buildNovaQL,
  type Collection,
  COLLECTIONS,
  emptyFilter,
  FILTER_OPERATORS,
  type FilterPredicate,
  type FilterState,
  isCollection,
  ME_CALL,
  NOW_CALL,
  type Operator,
  removePredicate,
  SelectionModel,
  setText,
  updatePredicate,
} from '@novaflow/view-blocks';
export {
  deserializeSavedView,
  isKnownRenderer,
  parseRender,
  type RenderClause,
  type SavedView,
  serializeSavedView,
} from '@novaflow/view-blocks';
