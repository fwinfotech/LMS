import { type CrdtDoc, xml } from '@novaflow/crdt';
import * as Y from 'yjs';

import {
  type Block,
  type DocModel,
  emptyDoc,
  isInlineBlock,
  type ListItem,
  type Mark,
  type TextRun,
} from './schema';

/**
 * Bridge between the framework-agnostic {@link DocModel} and the on-the-wire `Y.XmlFragment` body of
 * a NovaFlow document. This is the single representation that the WYSIWYG editor (via y-prosemirror),
 * the historical preview, the diff, and the structure-preserving restore all reconstruct from the op
 * log — so a version reconstructed from ops renders with identical structure to the live doc
 * (INV-RICH-ROUNDTRIP, FR-006).
 *
 * The XML shape mirrors ProseMirror's: each block is a `Y.XmlElement` whose nodeName encodes the
 * block type; inline content is a `Y.XmlText` whose formatting attributes carry the marks; lists hold
 * `listItem` element children, each a paragraph-like inline run.
 */

const BLOCK_TAG: Record<Block['type'], string> = {
  paragraph: 'paragraph',
  heading1: 'heading1',
  heading2: 'heading2',
  heading3: 'heading3',
  codeBlock: 'codeBlock',
  bulletList: 'bulletList',
  orderedList: 'orderedList',
};

const TAG_BLOCK: Record<string, Block['type']> = Object.fromEntries(
  Object.entries(BLOCK_TAG).map(([k, v]) => [v, k as Block['type']]),
);

/** Format attributes Y.XmlText understands; mirrors the supported mark set. */
interface RunFormat {
  bold?: true;
  italic?: true;
  code?: true;
  link?: string;
}

function marksToFormat(marks: Mark[] | undefined): RunFormat {
  const fmt: RunFormat = {};
  for (const m of marks ?? []) {
    if (m.type === 'bold') fmt.bold = true;
    else if (m.type === 'italic') fmt.italic = true;
    else if (m.type === 'code') fmt.code = true;
    else if (m.type === 'link') fmt.link = m.href;
  }
  return fmt;
}

function formatToMarks(attrs: Record<string, unknown> | null): Mark[] {
  const marks: Mark[] = [];
  if (!attrs) return marks;
  if (attrs['bold']) marks.push({ type: 'bold' });
  if (attrs['italic']) marks.push({ type: 'italic' });
  if (attrs['code']) marks.push({ type: 'code' });
  if (typeof attrs['link'] === 'string') marks.push({ type: 'link', href: attrs['link'] });
  return marks;
}

// IMPORTANT (Yjs): a Y.XmlText / Y.XmlElement only persists writes once it is ATTACHED to a document
// (directly or via an attached parent). So every helper below attaches the node to its parent first,
// then populates it — otherwise pre-attach inserts are silently dropped.

function writeRuns(target: Y.XmlText, runs: TextRun[]): void {
  for (const run of runs) {
    if (run.text.length === 0) continue;
    const fmt = marksToFormat(run.marks);
    target.insert(target.length, run.text, fmt as Record<string, unknown>);
  }
}

/** Create an inline block element, attach it to `parent`, then populate its text. */
function appendInlineBlock(
  parent: Y.XmlFragment | Y.XmlElement,
  tag: string,
  runs: TextRun[],
): void {
  const el = new Y.XmlElement(tag);
  parent.insert(parent.length, [el]);
  const text = new Y.XmlText();
  el.insert(0, [text]);
  writeRuns(text, runs);
}

function appendListItem(list: Y.XmlElement, item: ListItem): void {
  const li = new Y.XmlElement('listItem');
  list.insert(list.length, [li]);
  appendInlineBlock(li, 'paragraph', item.content);
}

function appendBlock(frag: Y.XmlFragment, block: Block): void {
  if (isInlineBlock(block)) {
    appendInlineBlock(frag, BLOCK_TAG[block.type], block.content);
    return;
  }
  const list = new Y.XmlElement(BLOCK_TAG[block.type]);
  frag.insert(frag.length, [list]);
  for (const item of block.items) appendListItem(list, item);
}

/** Overwrite the doc's `Y.XmlFragment` body with `model` (used for restore + tests). */
export function writeDocModel(doc: CrdtDoc, model: DocModel, name = 'body'): void {
  const frag = xml(doc, name);
  if (frag.length > 0) frag.delete(0, frag.length);
  for (const block of model.blocks) appendBlock(frag, block);
}

function readRuns(text: Y.XmlText): TextRun[] {
  const delta = text.toDelta() as Array<{ insert?: unknown; attributes?: Record<string, unknown> }>;
  const runs: TextRun[] = [];
  for (const d of delta) {
    if (typeof d.insert !== 'string') continue;
    const marks = formatToMarks(d.attributes ?? null);
    runs.push(marks.length > 0 ? { text: d.insert, marks } : { text: d.insert });
  }
  return runs;
}

function firstXmlText(el: Y.XmlElement): Y.XmlText | null {
  for (const child of el.toArray()) {
    if (child instanceof Y.XmlText) return child;
  }
  return null;
}

function readInline(el: Y.XmlElement): TextRun[] {
  const t = firstXmlText(el);
  return t ? readRuns(t) : [];
}

function readListItem(el: Y.XmlElement): ListItem {
  for (const child of el.toArray()) {
    if (child instanceof Y.XmlElement) return { content: readInline(child) };
  }
  return { content: [] };
}

/** Read the doc's `Y.XmlFragment` body back into a framework-agnostic {@link DocModel}. */
export function readDocModel(doc: CrdtDoc, name = 'body'): DocModel {
  const frag = xml(doc, name);
  const blocks: Block[] = [];
  for (const node of frag.toArray()) {
    if (!(node instanceof Y.XmlElement)) continue;
    const type = TAG_BLOCK[node.nodeName];
    if (!type) continue;
    if (type === 'bulletList' || type === 'orderedList') {
      const items: ListItem[] = [];
      for (const child of node.toArray()) {
        if (child instanceof Y.XmlElement && child.nodeName === 'listItem') {
          items.push(readListItem(child));
        }
      }
      blocks.push({ type, items });
    } else {
      blocks.push({ type, content: readInline(node) });
    }
  }
  return blocks.length > 0 ? { blocks } : emptyDoc();
}

export { isInlineBlock };
