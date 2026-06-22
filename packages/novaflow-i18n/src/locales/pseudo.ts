import type { Catalog, PartialCatalog } from '../catalog';
import { en } from './en';

/**
 * Pseudo-locale (FR-022) — generated from the `en` keys for testing. It accents and pads every
 * string so untranslated text and clipped layouts are obvious, WITHOUT translating ICU placeholders
 * (`{name}`) which must survive verbatim.
 */
const MAP: Record<string, string> = {
  a: 'á',
  e: 'é',
  i: 'í',
  o: 'ó',
  u: 'ú',
  A: 'Á',
  E: 'É',
  I: 'Í',
  O: 'Ó',
  U: 'Ú',
};

/** Accent letters outside `{…}` placeholders; pad to ~30% longer to surface truncation bugs. */
export function pseudoize(text: string): string {
  let out = '';
  let depth = 0;
  for (const ch of text) {
    if (ch === '{') depth++;
    if (ch === '}') {
      depth = Math.max(0, depth - 1);
      out += ch;
      continue;
    }
    out += depth > 0 ? ch : (MAP[ch] ?? ch);
  }
  const pad = '·'.repeat(Math.ceil(out.replace(/\{[^}]*\}/g, '').length * 0.3));
  return `[${out}${pad}]`;
}

export const pseudo: Catalog = Object.fromEntries(
  (Object.entries(en) as Array<[keyof Catalog, string]>).map(([key, value]) => [key, pseudoize(value)]),
) as Catalog;

export const pseudoPartial: PartialCatalog = pseudo;
