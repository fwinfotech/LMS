/**
 * Browser-safe entry for `@novaflow/crdt`. Everything the default entry exports EXCEPT
 * `PgOpLogStore` (the only symbol that pulls in `pg`/`@novaflow/database`). Web/RN clients import
 * `@novaflow/crdt/browser` to get the Yjs adapter, scalar LWW, the op-log model + bounded local log,
 * and `CrdtService` (which works against any injected `OpLogStore`) — without a node-only dependency
 * reaching the bundle. The server keeps using the default entry with `PgOpLogStore`.
 */
export { CrdtService, type CrdtServiceDeps, type LoadedDoc } from './crdt-service';
export {
  type AppendOpInput,
  boundLocalLog,
  type OpLogStore,
  type Snapshot,
  type StoredOp,
} from './op-log';
export { compareScalar, resolveScalar, type ScalarWrite } from './scalar';
export {
  applyUpdate,
  captureUpdate,
  type CrdtDoc,
  createDoc,
  diffUpdate,
  encodeState,
  encodeStateVector,
  list,
  map,
  mergeUpdates,
  text,
  type Update,
  xml,
} from './yjs-adapter';
