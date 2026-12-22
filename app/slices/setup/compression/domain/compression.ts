/**
 * Which pages the server compresses, and how. Pure rules; the server plugin
 * (`server/plugins/compression.ts`) applies them to the page it sends.
 */

export type ContentEncoding = 'br' | 'gzip';

/**
 * Below this a page is not worth the work: the headers alone are a few
 * hundred bytes, and a compressed small body can come out larger.
 */
export const MIN_COMPRESS_BYTES = 1024;

/**
 * Brotli quality for a page compressed on each request. 11, the default, is
 * for files compressed once at build time; on a page of 170 KB it costs tens
 * of milliseconds. 5 keeps most of the gain at a few.
 */
export const BROTLI_QUALITY = 5;

/** The order we prefer: brotli is smaller than gzip on the same text. */
const PREFERRED: ContentEncoding[] = ['br', 'gzip'];

/**
 * The encoding to answer with, from the request's `Accept-Encoding`, or null
 * to send the page as it is. An encoding the client lists with `q=0` is one it
 * refuses, not one it accepts.
 */
export function pickEncoding(acceptEncoding: string | null | undefined): ContentEncoding | null {
  if (!acceptEncoding) return null;
  const accepted = new Set<string>();
  for (const part of acceptEncoding.split(',')) {
    const [rawName, ...params] = part.split(';');
    const name = rawName!.trim().toLowerCase();
    if (!name) continue;
    const q = params
      .map((param) => param.trim().toLowerCase())
      .find((param) => param.startsWith('q='));
    if (q !== undefined && !(Number(q.slice(2)) > 0)) continue;
    accepted.add(name);
  }
  return PREFERRED.find((encoding) => accepted.has(encoding)) ?? null;
}

/** Text that compresses; images, video and fonts are compressed already. */
export function isCompressibleType(contentType: string | null | undefined): boolean {
  if (!contentType) return false;
  const type = contentType.split(';')[0]!.trim().toLowerCase();
  return (
    type.startsWith('text/') ||
    type === 'application/json' ||
    type === 'application/javascript' ||
    type === 'application/xml' ||
    type === 'image/svg+xml' ||
    type.endsWith('+json') ||
    type.endsWith('+xml')
  );
}
