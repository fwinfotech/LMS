import { describe, expect, it } from 'vitest';

import {
  BLOCK_TYPES,
  emptyDoc,
  isBlockType,
  isMarkType,
  MARK_TYPES,
} from './schema';

/**
 * The supported rich-text schema is EXACTLY the set the spec names (FR-002, FR-003) — nothing outside
 * it is admitted. This pins the contract every other module (renderer, sanitizer, editor) closes over.
 */
describe('rich-text schema', () => {
  it('admits exactly the supported block set', () => {
    expect([...BLOCK_TYPES].sort()).toEqual(
      ['bulletList', 'codeBlock', 'heading1', 'heading2', 'heading3', 'orderedList', 'paragraph'].sort(),
    );
  });

  it('admits exactly the supported inline-mark set', () => {
    expect([...MARK_TYPES].sort()).toEqual(['bold', 'code', 'italic', 'link'].sort());
  });

  it('rejects anything outside the supported set', () => {
    for (const bad of ['table', 'image', 'blockquote', 'heading4', 'div', '']) {
      expect(isBlockType(bad)).toBe(false);
    }
    for (const bad of ['strike', 'underline', 'highlight', 'mention', '']) {
      expect(isMarkType(bad)).toBe(false);
    }
  });

  it('the empty document is a single empty paragraph (FR-008)', () => {
    expect(emptyDoc()).toEqual({ blocks: [{ type: 'paragraph', content: [] }] });
  });
});
