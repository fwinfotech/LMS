export {
  type AttributedWrite,
  type Candidate,
  type ConflictCard,
  type ConflictRule,
  distinctValuesRule,
  type Resolution,
  toCandidate,
} from './conflict';
export {
  type AuditPort,
  ConflictService,
  type ConflictServiceDeps,
  type DetectResult,
} from './conflict-service';
export { type ConflictStore, type StatusFilter } from './conflict-store';
export { InMemoryConflictStore } from './in-memory-conflict-store';
