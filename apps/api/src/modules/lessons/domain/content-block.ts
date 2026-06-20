import { ValidationFailedError } from '@repo/shared-kernel';

// 'scorm'/'lti' (052) are richer standards-based content kinds deferred by 012; the block carries only a
// reference (packageId / toolPlacementId) in `assetKey` — package/tool bytes live in the 052 tables.
export const BLOCK_KINDS = ['text', 'video', 'file', 'embed', 'scorm', 'lti'] as const;
export type BlockKind = (typeof BLOCK_KINDS)[number];
export const isBlockKind = (v: string): v is BlockKind =>
  (BLOCK_KINDS as readonly string[]).includes(v);

export interface BlockData {
  id: string;
  kind: BlockKind;
  text: string | null;
  assetKey: string | null;
  url: string | null;
  position: number;
}

export interface BlockInput {
  kind: string;
  text?: string;
  assetKey?: string;
  url?: string;
}

const fail = (message: string): never => {
  throw new ValidationFailedError(message, [{ field: 'block', message }]);
};

/**
 * Validate a content block by kind (FR-004/006): text/embed are inline, video/file only ever carry a
 * reference to a stored asset — the asset bytes never travel through this flow.
 */
export const validateBlock = (input: BlockInput): Omit<BlockData, 'id' | 'position'> => {
  if (!isBlockKind(input.kind)) return fail(`Unknown block kind "${input.kind}"`);
  switch (input.kind) {
    case 'text':
      if (input.text === undefined || input.text.trim().length === 0)
        fail('A text block needs text');
      return { kind: 'text', text: input.text ?? '', assetKey: null, url: null };
    case 'video':
    case 'file':
      if (input.assetKey === undefined || input.assetKey.length === 0) {
        fail(`A ${input.kind} block needs an asset reference`);
      }
      return {
        kind: input.kind,
        text: input.text ?? null,
        assetKey: input.assetKey ?? '',
        url: null,
      };
    case 'embed': {
      if (input.url === undefined) fail('An embed block needs a url');
      try {
        const u = new URL(input.url ?? '');
        if (u.protocol !== 'https:' && u.protocol !== 'http:') fail('embed url must be http(s)');
      } catch {
        fail('embed url must be a valid http(s) URL');
      }
      return { kind: 'embed', text: input.text ?? null, assetKey: null, url: input.url ?? '' };
    }
    case 'scorm':
    case 'lti':
      // 052: the reference (packageId / toolPlacementId) rides in assetKey; bytes/config live in 052 tables.
      if (input.assetKey === undefined || input.assetKey.length === 0) {
        fail(
          `A ${input.kind} block needs a ${input.kind === 'scorm' ? 'package' : 'placement'} reference`,
        );
      }
      return {
        kind: input.kind,
        text: input.text ?? null,
        assetKey: input.assetKey ?? '',
        url: null,
      };
  }
};
