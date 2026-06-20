import * as Y from 'yjs';

/**
 * Thin adapter over Yjs (PRD §3: "wrap behind an internal @novaflow/crdt adapter so it can
 * be swapped"). Collaborative content (rich text, checklists, board layout, doc bodies) lives
 * in Yjs documents; mutations are captured as binary updates persisted to the op log (§5.3).
 */
export type Update = Uint8Array;
export type CrdtDoc = Y.Doc;

export function createDoc(): CrdtDoc {
  return new Y.Doc();
}

/**
 * Apply a binary update. An optional `origin` tags the resulting transaction so an `update` observer
 * can tell a locally-produced edit from a remotely-applied one (used by the rich editor session to
 * avoid re-committing pulled ops).
 */
export function applyUpdate(doc: CrdtDoc, update: Update, origin?: unknown): void {
  Y.applyUpdate(doc, update, origin);
}

/** Full state of a doc as a single update (used for snapshots). */
export function encodeState(doc: CrdtDoc): Update {
  return Y.encodeStateAsUpdate(doc);
}

export function encodeStateVector(doc: CrdtDoc): Uint8Array {
  return Y.encodeStateVector(doc);
}

export function mergeUpdates(updates: readonly Update[]): Update {
  return Y.mergeUpdates([...updates]);
}

/** The update needed to bring a peer at `stateVector` up to date (delta sync). */
export function diffUpdate(doc: CrdtDoc, stateVector: Uint8Array): Update {
  return Y.encodeStateAsUpdate(doc, stateVector);
}

/** Run a mutation inside one transaction and return the binary update it produced. */
export function captureUpdate(doc: CrdtDoc, mutate: () => void): Update {
  let captured: Update = new Uint8Array();
  const handler = (update: Update): void => {
    captured = update;
  };
  doc.on('update', handler);
  try {
    Y.transact(doc, mutate);
  } finally {
    doc.off('update', handler);
  }
  return captured;
}

/** Named collaborative collections. */
export const text = (doc: CrdtDoc, name = 'content'): Y.Text => doc.getText(name);
export const list = <T>(doc: CrdtDoc, name: string): Y.Array<T> => doc.getArray<T>(name);
export const map = <T>(doc: CrdtDoc, name: string): Y.Map<T> => doc.getMap<T>(name);

/**
 * The document's rich-text body as a `Y.XmlFragment` (053). This is the ProseMirror-compatible
 * shared type that `y-prosemirror` binds the WYSIWYG editor to; merges are Yjs-deterministic and
 * order-independent like any other Yjs type. Exported from both the server (`index.ts`) and the
 * browser (`browser.ts`) entries so the editor, the historical preview, and the structure-preserving
 * restore all share one accessor. Default name `body` (kept distinct from the plain `content` text).
 */
export const xml = (doc: CrdtDoc, name = 'body'): Y.XmlFragment => doc.getXmlFragment(name);
