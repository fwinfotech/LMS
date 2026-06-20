/**
 * Item fetcher (050). GETs a signed 013 delivery link and writes the bytes to a local path via the
 * `FileSystemPort`, resolving the written byte count. A fetch/write failure is surfaced as a thrown error
 * so the download manager can record a RETAINABLE item failure (the lesson stays out of `available`,
 * FR-003/009). The signed URL is never logged (Art. V).
 */
import type { FileSystemPort } from './file-system';

export type ItemFetcher = (localPath: string, url: string) => Promise<number>;

/**
 * Build an item fetcher over a `FileSystemPort`. The default device binding has the filesystem perform the
 * HTTP GET + write (RNFS `downloadFile`); a token provider is accepted for parity with the rest of the
 * client, though signed links already carry their own short-lived authorization.
 */
export const makeItemFetcher =
  (fs: FileSystemPort): ItemFetcher =>
  async (localPath, url) => {
    const bytes = await fs.writeItem(localPath, url);
    if (!Number.isFinite(bytes) || bytes < 0) {
      throw new Error('download produced no bytes');
    }
    return bytes;
  };
