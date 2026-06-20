import { type DocModel, renderHtml } from '@novaflow/rich-text';
import { useMemo } from 'react';

import { theme } from '../theme';

/**
 * Thin presentation wrapper around the shared `@novaflow/rich-text` HTML renderer (053, US2/US4).
 * Used by the time-travel preview pane and the diff so the historical content renders with the SAME
 * formatting path as the live editor (FR-016). The renderer's output is already sanitized (escaped
 * text, allow-listed tags, safe-scheme hrefs only), so `dangerouslySetInnerHTML` here is safe — it
 * never receives un-rendered user markup.
 */
// Large-document graceful degradation (053 edge case / SC-007): cap the number of blocks rendered in
// a single preview pass so a pathologically large document never freezes the tab. The full document
// is still safely persisted; only the preview render is bounded, with an explicit notice.
const MAX_PREVIEW_BLOCKS = 2000;

export function RichView({ model }: { model: DocModel }) {
  const truncated = model.blocks.length > MAX_PREVIEW_BLOCKS;
  const html = useMemo(
    () => renderHtml(truncated ? { blocks: model.blocks.slice(0, MAX_PREVIEW_BLOCKS) } : model),
    [model, truncated],
  );
  return (
    <div>
      <div
        className="rich-view"
        style={{ color: theme.text, fontSize: 14, lineHeight: 1.6 }}
        // renderHtml output is sanitized by construction (escaped text, allow-listed tags, safe hrefs).
        dangerouslySetInnerHTML={{ __html: html }}
      />
      {truncated && (
        <div style={{ color: theme.muted, fontSize: 12, marginTop: 8 }}>
          Preview truncated to the first {MAX_PREVIEW_BLOCKS} blocks for performance.
        </div>
      )}
    </div>
  );
}
