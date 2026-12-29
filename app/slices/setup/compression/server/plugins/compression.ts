import { brotliCompress, constants, gzip } from 'node:zlib';
import { promisify } from 'node:util';
import {
  BROTLI_QUALITY,
  MIN_COMPRESS_BYTES,
  isCompressibleType,
  pickEncoding,
} from '../../domain/compression';

const brotli = promisify(brotliCompress);
const gzipAsync = promisify(gzip);

/**
 * Compresses every page the renderer sends, the landing and the console's
 * shell alike (RANCH-75). Without it the landing went out as 172 KB of HTML
 * to a phone that asked for brotli.
 *
 * In the app and not at the ingress: an install may have nothing in front of
 * it, and what a visitor downloads must not depend on whether something is.
 * The files under `/_nuxt` and `public/` are compressed once, at build time
 * (`compressPublicAssets` in this slice's `nuxt.config.ts`); this is for what
 * is rendered per request.
 */
export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('render:response', async (response, { event }) => {
    if (typeof response.body !== 'string') return;
    // Nuxt renders the error page by a request to itself with the visitor's
    // headers, and reads the answer as text: compressed, it would come out broken.
    if (getRequestHeader(event, 'x-nuxt-error')) return;
    const headers = (response.headers ?? {}) as Record<string, string>;
    if (headers['content-encoding'] || getResponseHeader(event, 'content-encoding')) return;
    const type = headers['content-type'] ?? String(getResponseHeader(event, 'content-type') ?? '');
    if (!isCompressibleType(type)) return;

    const raw = Buffer.from(response.body, 'utf8');
    if (raw.byteLength < MIN_COMPRESS_BYTES) return;

    // The answer now depends on the request's encoding, whether or not this
    // one is compressed: a cache in between must keep the two apart.
    appendResponseHeader(event, 'Vary', 'Accept-Encoding');
    const encoding = pickEncoding(getRequestHeader(event, 'accept-encoding'));
    if (!encoding) return;

    response.body =
      encoding === 'br'
        ? await brotli(raw, {
            params: {
              [constants.BROTLI_PARAM_QUALITY]: BROTLI_QUALITY,
              [constants.BROTLI_PARAM_SIZE_HINT]: raw.byteLength,
            },
          })
        : await gzipAsync(raw);
    response.headers = { ...headers, 'content-encoding': encoding };
  });
});
