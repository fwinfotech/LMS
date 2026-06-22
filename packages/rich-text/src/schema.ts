/**
 * The supported rich-text schema for NovaFlow documents (FR-002, FR-003).
 *
 * This is a framework-agnostic description of exactly which blocks and inline marks a NovaFlow
 * document may contain. It is the single source of truth shared by the live editor (TipTap /
 * ProseMirror over a `Y.XmlFragment`), the historical preview, the diff, and the paste sanitizer —
 * so a version reconstructed from the op log renders with identical structure to the live doc.
 *
 * Anything outside this set is coerced to the nearest supported form or dropped during paste/import
 * (see sanitize.ts); it is never persisted as executable or remote-loading markup.
 */

/** Block-level node names. */
export type BlockType =
  | 'paragraph'
  | 'heading1'
  | 'heading2'
  | 'heading3'
  | 'bulletList'
  | 'orderedList'
  | 'codeBlock';

/** Inline mark names. */
export type MarkType = 'bold' | 'italic' | 'code' | 'link';

/** The supported block set, in a stable order. */
export const BLOCK_TYPES: readonly BlockType[] = [
  'paragraph',
  'heading1',
  'heading2',
  'heading3',
  'bulletList',
  'orderedList',
  'codeBlock',
] as const;

/** The supported inline-mark set, in a stable order. */
export const MARK_TYPES: readonly MarkType[] = ['bold', 'italic', 'code', 'link'] as const;

/** Heading blocks carry a level derived from their type, for convenience. */
export const HEADING_LEVELS: Readonly<Record<'heading1' | 'heading2' | 'heading3', 1 | 2 | 3>> = {
  heading1: 1,
  heading2: 2,
  heading3: 3,
};

export function isBlockType(value: string): value is BlockType {
  return (BLOCK_TYPES as readonly string[]).includes(value);
}

export function isMarkType(value: string): value is MarkType {
  return (MARK_TYPES as readonly string[]).includes(value);
}

/** A single inline mark applied to a text run. `link` carries an href. */
export type Mark = { type: 'bold' | 'italic' | 'code' } | { type: 'link'; href: string };

/** An inline text run with zero or more marks. */
export interface TextRun {
  text: string;
  marks?: Mark[];
}

/** A list item is a sequence of inline runs (single-paragraph items in v1). */
export interface ListItem {
  content: TextRun[];
}

/** A block node. Lists hold `items`; every other block holds inline `content`. */
export type Block =
  | { type: 'paragraph' | 'heading1' | 'heading2' | 'heading3' | 'codeBlock'; content: TextRun[] }
  | { type: 'bulletList' | 'orderedList'; items: ListItem[] };

/** A whole document is an ordered list of blocks. */
export interface DocModel {
  blocks: Block[];
}

/** The canonical empty document: a single empty paragraph (FR-008). */
export function emptyDoc(): DocModel {
  return { blocks: [{ type: 'paragraph', content: [] }] };
}

/** Narrowing helper: does this block hold inline content (vs. list items)? */
export function isInlineBlock(
  block: Block,
): block is { type: 'paragraph' | 'heading1' | 'heading2' | 'heading3' | 'codeBlock'; content: TextRun[] } {
  return block.type !== 'bulletList' && block.type !== 'orderedList';
}

/** Narrowing helper: is this a list block? */
export function isListBlock(
  block: Block,
): block is { type: 'bulletList' | 'orderedList'; items: ListItem[] } {
  return block.type === 'bulletList' || block.type === 'orderedList';
}
