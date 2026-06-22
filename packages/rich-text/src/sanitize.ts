import {
  type Block,
  type DocModel,
  emptyDoc,
  type ListItem,
  type Mark,
  type TextRun,
} from './schema';
import { safeHref } from './url';

/**
 * Paste / import coercion (FR-007, Constitution VII). Takes arbitrary external HTML (Word, web pages)
 * and coerces it to the supported block/inline set with a strict allow-list:
 *   - `<script>`/`<style>`/`<iframe>`/`<object>` and their contents are dropped entirely.
 *   - No attribute except a link `href` survives, and the href must pass the safe-scheme allow-list
 *     (http(s)/mailto) or the link is demoted to plain text — so no remote `src`, no `javascript:`.
 *   - Unsupported tags are unwrapped (their inline children are kept) or coerced to the nearest
 *     supported block; nothing executable or remote-loading is ever produced.
 *
 * Framework-agnostic: a tiny purpose-built tokenizer is used instead of the DOM, so the same code path
 * runs in the browser (paste) and in node (tests).
 */

type Token =
  | { kind: 'open'; tag: string; attrs: Record<string, string> }
  | { kind: 'close'; tag: string }
  | { kind: 'text'; text: string };

const VOID_TAGS = new Set(['br', 'hr', 'img', 'input', 'meta', 'link']);
const DROP_TAGS = new Set(['script', 'style', 'iframe', 'object', 'embed', 'noscript', 'svg', 'head']);

const BLOCK_TAG_MAP: Record<string, Block['type']> = {
  p: 'paragraph',
  div: 'paragraph',
  h1: 'heading1',
  h2: 'heading2',
  h3: 'heading3',
  h4: 'heading3',
  h5: 'heading3',
  h6: 'heading3',
  pre: 'codeBlock',
  ul: 'bulletList',
  ol: 'orderedList',
};

function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&');
}

function parseAttrs(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const re = /([a-zA-Z][a-zA-Z0-9-]*)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) !== null) {
    attrs[m[1]!.toLowerCase()] = decodeEntities(m[3] ?? m[4] ?? '');
  }
  return attrs;
}

function tokenize(html: string): Token[] {
  const tokens: Token[] = [];
  const re = /<\/?([a-zA-Z][a-zA-Z0-9]*)([^>]*?)\/?>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    if (m[3] !== undefined) {
      const text = decodeEntities(m[3]);
      if (text.length > 0) tokens.push({ kind: 'text', text });
      continue;
    }
    const tag = m[1]!.toLowerCase();
    const isClose = m[0].startsWith('</');
    if (isClose) tokens.push({ kind: 'close', tag });
    else tokens.push({ kind: 'open', tag, attrs: parseAttrs(m[2] ?? '') });
  }
  return tokens;
}

interface InlineState {
  bold: boolean;
  italic: boolean;
  code: boolean;
  link: string | null;
}

function marksFrom(state: InlineState): Mark[] {
  const marks: Mark[] = [];
  if (state.bold) marks.push({ type: 'bold' });
  if (state.italic) marks.push({ type: 'italic' });
  if (state.code) marks.push({ type: 'code' });
  if (state.link) marks.push({ type: 'link', href: state.link });
  return marks;
}

/** Parse arbitrary HTML into a sanitized {@link DocModel}. */
export function sanitizeHtml(html: string): DocModel {
  const tokens = tokenize(html);
  const blocks: Block[] = [];

  type InlineBlockType = Exclude<Block['type'], 'bulletList' | 'orderedList'>;
  let current: { type: InlineBlockType; runs: TextRun[] } | null = null;
  let list: { type: 'bulletList' | 'orderedList'; items: ListItem[] } | null = null;
  let listItemRuns: TextRun[] | null = null;
  const inline: InlineState = { bold: false, italic: false, code: false, link: null };
  let dropDepth = 0;

  const flushBlock = (): void => {
    if (current && current.runs.length > 0) blocks.push({ type: current.type, content: current.runs });
    current = null;
  };
  const flushList = (): void => {
    if (list && list.items.length > 0) blocks.push(list);
    list = null;
    listItemRuns = null;
  };

  const pushText = (text: string): void => {
    if (dropDepth > 0) return;
    const normalized = text.replace(/\s+/g, ' ');
    if (normalized.trim() === '' && normalized === ' ' && !current && !listItemRuns) return;
    const marks = marksFrom(inline);
    const run: TextRun = marks.length > 0 ? { text: normalized, marks } : { text: normalized };
    if (listItemRuns) listItemRuns.push(run);
    else {
      if (!current) current = { type: 'paragraph', runs: [] };
      current.runs.push(run);
    }
  };

  for (const tok of tokens) {
    if (tok.kind === 'text') {
      pushText(tok.text);
      continue;
    }
    if (tok.kind === 'open') {
      if (DROP_TAGS.has(tok.tag)) {
        dropDepth += 1;
        continue;
      }
      if (dropDepth > 0) continue;
      if (VOID_TAGS.has(tok.tag)) {
        if (tok.tag === 'br') pushText(' ');
        continue;
      }
      switch (tok.tag) {
        case 'b':
        case 'strong':
          inline.bold = true;
          break;
        case 'i':
        case 'em':
          inline.italic = true;
          break;
        case 'code':
          inline.code = true;
          break;
        case 'a': {
          const href = tok.attrs['href'] ? safeHref(tok.attrs['href']) : null;
          inline.link = href; // unsafe/missing href -> no link mark (text only)
          break;
        }
        case 'ul':
        case 'ol':
          flushBlock();
          flushList();
          list = { type: tok.tag === 'ul' ? 'bulletList' : 'orderedList', items: [] };
          break;
        case 'li':
          listItemRuns = [];
          break;
        case 'p':
        case 'div':
        case 'h1':
        case 'h2':
        case 'h3':
        case 'h4':
        case 'h5':
        case 'h6':
        case 'pre': {
          flushBlock();
          if (!list) current = { type: BLOCK_TAG_MAP[tok.tag] as InlineBlockType, runs: [] };
          break;
        }
        default:
          // Unknown tag: unwrap (keep inline children).
          break;
      }
      continue;
    }
    // close
    if (DROP_TAGS.has(tok.tag)) {
      if (dropDepth > 0) dropDepth -= 1;
      continue;
    }
    if (dropDepth > 0) continue;
    switch (tok.tag) {
      case 'b':
      case 'strong':
        inline.bold = false;
        break;
      case 'i':
      case 'em':
        inline.italic = false;
        break;
      case 'code':
        inline.code = false;
        break;
      case 'a':
        inline.link = null;
        break;
      case 'li':
        if (list && listItemRuns) list.items.push({ content: listItemRuns });
        listItemRuns = null;
        break;
      case 'ul':
      case 'ol':
        flushList();
        break;
      case 'p':
      case 'div':
      case 'h1':
      case 'h2':
      case 'h3':
      case 'h4':
      case 'h5':
      case 'h6':
      case 'pre':
        flushBlock();
        break;
      default:
        break;
    }
  }

  flushBlock();
  flushList();
  return blocks.length > 0 ? { blocks } : emptyDoc();
}
