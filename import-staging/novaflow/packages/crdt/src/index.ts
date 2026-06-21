export { CrdtService, type CrdtServiceDeps, type LoadedDoc } from './crdt-service';
export {
  type AppendOpInput,
  boundLocalLog,
  type OpLogStore,
  type Snapshot,
  type StoredOp,
} from './op-log';
export { PgOpLogStore } from './pg-op-log';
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
