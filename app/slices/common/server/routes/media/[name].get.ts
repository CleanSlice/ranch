import { MEDIA_FILES, byteRange } from '../../../utils/byteRange';

/**
 * The landing's films with byte ranges (RANCH-60). Safari and every browser
 * on an iPhone play a video only when the server answers a `Range` request
 * with that piece (206); Nitro's handler for `public/` sends the whole file
 * whatever was asked. The film is still a public asset: this route takes it
 * once through the server's own handler and keeps it in memory, so the
 * address of the file on disk is never guessed, in dev or in the image.
 *
 * Only the names in MEDIA_FILES: the address is a name, never a path.
 */
const kept = new Map<string, Promise<Uint8Array>>();

function load(file: string): Promise<Uint8Array> {
  let body = kept.get(file);
  if (!body) {
    body = useNitroApp()
      .localFetch(file, { headers: { 'accept-encoding': 'identity' } })
      .then(async (res) => {
        if (!res.ok) throw new Error(`${file}: ${res.status}`);
        return new Uint8Array(await res.arrayBuffer());
      });
    // A failed read is not kept: the next request tries again.
    body.catch(() => kept.delete(file));
    kept.set(file, body);
  }
  return body;
}

export default defineEventHandler(async (event) => {
  const entry = MEDIA_FILES[getRouterParam(event, 'name') ?? ''];
  if (!entry) throw createError({ statusCode: 404 });

  let body: Uint8Array;
  try {
    body = await load(entry.file);
  } catch {
    throw createError({ statusCode: 404 });
  }

  setResponseHeader(event, 'Content-Type', entry.type);
  setResponseHeader(event, 'Accept-Ranges', 'bytes');
  // The films change with a release: a day in a cache, then asked again.
  setResponseHeader(event, 'Cache-Control', 'public, max-age=86400');

  const range = byteRange(getRequestHeader(event, 'range'), body.length);
  if (range === 'unsatisfiable') {
    setResponseHeader(event, 'Content-Range', `bytes */${body.length}`);
    setResponseStatus(event, 416);
    return '';
  }
  if (!range) {
    setResponseHeader(event, 'Content-Length', body.length);
    return event.method === 'HEAD' ? '' : body;
  }
  setResponseStatus(event, 206);
  setResponseHeader(event, 'Content-Range', `bytes ${range.start}-${range.end}/${body.length}`);
  setResponseHeader(event, 'Content-Length', range.end - range.start + 1);
  return event.method === 'HEAD' ? '' : body.subarray(range.start, range.end + 1);
});
