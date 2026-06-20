import { type Block, type DocModel, type TextRun } from './schema';

/**
 * Render a {@link DocModel} to plain text (diff input + mobile fallback). Block boundaries become
 * newlines; list items get a bullet/number prefix. Carries no markup — purely the visible characters.
 */
function runsText(runs: TextRun[]): string {
  return runs.map((r) => r.text).join('');
}

function blockText(block: Block): string {
  switch (block.type) {
    case 'paragraph':
    case 'heading1':
    case 'heading2':
    case 'heading3':
    case 'codeBlock':
      return runsText(block.content);
    case 'bulletList':
      return block.items.map((i) => `• ${runsText(i.content)}`).join('\n');
    case 'orderedList':
      return block.items.map((i, n) => `${n + 1}. ${runsText(i.content)}`).join('\n');
  }
}

export function renderText(model: DocModel): string {
  return model.blocks.map(blockText).join('\n');
}
