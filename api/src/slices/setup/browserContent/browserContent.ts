import type { Response } from 'express';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';

/**
 * The one rule for bytes this API sends to a browser outside the JSON
 * envelope (RANCH-79).
 *
 * Stored or uploaded bytes are whatever somebody put there, and the type
 * kept beside them is whatever their browser said. Sent under that type
 * from this origin, an HTML or SVG document would run as a page of the
 * console. So:
 *
 *  - a type is sent as itself only when it is on `INLINE_SAFE_TYPES`;
 *    anything else goes out as `application/octet-stream`, as a download;
 *  - a type on the list is shown in the browser only when the caller asks
 *    for it (`wantInline`), and is a download otherwise;
 *  - the type is never worked out from a file name or from the bytes: no
 *    stored type means a download;
 *  - every answer says `nosniff`, carries a sandboxing content policy and
 *    is not kept by any cache.
 *
 * `sendStoredContent` is for bytes somebody stored. `sendDownload` is for a
 * file the API builds itself (an archive, an export), whose type the code
 * names: always a download, under the same three headers.
 *
 * It lives in `setup` so that the slices that send bytes share it without
 * importing each other. `browserContent.census.spec.ts` reads the source
 * and fails for a handler that writes the response without it.
 */

/** Types a browser may show from this origin. */
export const INLINE_SAFE_TYPES: ReadonlySet<string> = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'text/plain',
  'text/markdown',
  'text/csv',
]);

/** What a type off the list is sent as: bytes a browser only saves. */
export const DOWNLOAD_TYPE = 'application/octet-stream';

/** No script, no plugin, no request of its own, whatever the bytes are. */
export const STORED_CONTENT_POLICY = "sandbox; default-src 'none'";

/** A content type without its parameters, lower-cased. */
function bareType(contentType: string | null | undefined): string {
  return (contentType ?? '').split(';')[0].trim().toLowerCase();
}

/** Whether a browser may show this type from this origin. */
export function isInlineSafeType(
  contentType: string | null | undefined,
): boolean {
  return INLINE_SAFE_TYPES.has(bareType(contentType));
}

/**
 * A stored text file carries its MIME type without a charset, and a browser
 * shown `text/plain` alone guesses the encoding from its locale: a Cyrillic
 * document opened in a new tab came out as mojibake. Everything this API
 * stores as text is UTF-8, so say so.
 *
 * Only the type that was checked goes out, and for text its charset. Any
 * other parameter of a stored type is dropped, and so is anything after a
 * comma: a browser handed two types in one header takes the last, which is
 * not the one this file looked at.
 */
export function contentTypeForBrowser(contentType: string): string {
  const bare = bareType(contentType);
  if (!bare.startsWith('text/')) return bare;
  const charset = /;\s*charset=([\w.:+-]+)/i.exec(contentType)?.[1];
  return `${bare}; charset=${charset ?? 'utf-8'}`;
}

/**
 * A file name cut down to what cannot leave the quoted `filename=` parameter
 * or start a header of its own: letters, digits, dot, dash, underscore and
 * space. For display only: no stored object is addressed by any part of it.
 */
export function sanitizeFilename(name: string, fallback = 'download'): string {
  return (name ?? '').replace(/[^\w.\- ]+/g, '_').slice(0, 120) || fallback;
}

/**
 * RFC 6266 / 5987: the cleaned ASCII `filename` for old clients plus a UTF-8
 * `filename*` for everyone else, so a Cyrillic or Japanese document name
 * survives the trip to the browser's download prompt.
 */
export function contentDisposition(
  disposition: 'inline' | 'attachment',
  filename: string,
): string {
  const plain = `${disposition}; filename="${sanitizeFilename(filename)}"`;
  let encoded: string;
  try {
    encoded = encodeURIComponent(filename ?? '').replace(
      /['()*]/g,
      (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
    );
  } catch {
    // A name that is not well-formed UTF-16 cannot be encoded; the cleaned
    // name is all the browser gets.
    return plain;
  }
  return encoded ? `${plain}; filename*=UTF-8''${encoded}` : plain;
}

/** Sent with every answer, whatever the bytes are. */
const GUARD_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': STORED_CONTENT_POLICY,
  'Cache-Control': 'private, no-store',
  // A console on another origin reads the file name back off the answer.
  'Access-Control-Expose-Headers': 'Content-Disposition',
};

/** Puts the first byte out itself, once the headers are set. */
export type BodyWriter = (res: Response) => void | Promise<void>;

type Body = Buffer | string | Readable | BodyWriter;

export interface IStoredContent {
  body: Body;
  /** The type recorded when the bytes were stored, if any was. */
  storedType: string | null | undefined;
  /** For the download prompt; cleaned here. */
  filename: string;
  /** Show it in the browser when its type allows that. Default: download. */
  wantInline?: boolean;
  /** For a stream, when the caller knows it. */
  contentLength?: number | null;
}

export interface IDownload {
  body: Body;
  /** The type of a file the API built; named by code, never by a caller. */
  contentType: string;
  filename: string;
  contentLength?: number | null;
}

/** Send bytes somebody stored or uploaded. */
export async function sendStoredContent(
  res: Response,
  content: IStoredContent,
): Promise<void> {
  const safe = isInlineSafeType(content.storedType);
  const inline = safe && content.wantInline === true;
  setHeaders(res, {
    'Content-Type': safe
      ? contentTypeForBrowser(content.storedType as string)
      : DOWNLOAD_TYPE,
    'Content-Disposition': contentDisposition(
      inline ? 'inline' : 'attachment',
      content.filename,
    ),
    ...lengthHeader(content.body, content.contentLength),
  });
  await write(res, content.body);
}

/** Send a file the API built itself: always a download. */
export async function sendDownload(
  res: Response,
  download: IDownload,
): Promise<void> {
  setHeaders(res, {
    'Content-Type': download.contentType,
    'Content-Disposition': contentDisposition('attachment', download.filename),
    ...lengthHeader(download.body, download.contentLength),
  });
  await write(res, download.body);
}

function setHeaders(res: Response, headers: Record<string, string>): void {
  for (const [name, value] of Object.entries({
    ...headers,
    ...GUARD_HEADERS,
  })) {
    res.setHeader(name, value);
  }
}

function lengthHeader(
  body: Body,
  known: number | null | undefined,
): Record<string, string> {
  if (Buffer.isBuffer(body)) return { 'Content-Length': String(body.length) };
  if (typeof body === 'string') {
    return { 'Content-Length': String(Buffer.byteLength(body)) };
  }
  return typeof known === 'number' ? { 'Content-Length': String(known) } : {};
}

async function write(res: Response, body: Body): Promise<void> {
  if (Buffer.isBuffer(body) || typeof body === 'string') {
    res.end(body);
    return;
  }
  if (typeof body === 'function') {
    await body(res);
    return;
  }
  // pipeline() (unlike .pipe()) tears the source down when the client goes
  // away, so a cancelled preview does not leak a storage socket. Once the
  // headers are out an error can only cut the answer short, which is what a
  // reader should see: a truncated download, not a "complete" one.
  try {
    await pipeline(body, res);
  } catch (err) {
    if (!res.headersSent) throw err;
    res.destroy();
  }
}
