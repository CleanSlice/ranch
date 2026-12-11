/**
 * The landing's films, served in pieces (RANCH-60). Safari, and every browser
 * on an iPhone, plays a video only from a server that answers a `Range`
 * request with the piece asked for; Nitro's handler for `public/` always
 * sends the whole file. `server/routes/media/[name].get.ts` serves these
 * names with this arithmetic.
 */

/** The films the route serves, by the name in its address: never a path. */
export const MEDIA_FILES: Readonly<Record<string, { file: string; type: string }>> = {
  'showcase-1080.mp4': { file: '/landing/showcase-1080.mp4', type: 'video/mp4' },
  'hero-loop-1080.mp4': { file: '/landing/hero-loop-1080.mp4', type: 'video/mp4' },
  'hero-loop-1440.mp4': { file: '/landing/hero-loop-1440.mp4', type: 'video/mp4' },
  'hero-loop-1080.webm': { file: '/landing/hero-loop-1080.webm', type: 'video/webm' },
  'hero-loop-1440.webm': { file: '/landing/hero-loop-1440.webm', type: 'video/webm' },
};

/** First and last byte, both counted in. */
export interface IByteRange {
  start: number;
  end: number;
}

/**
 * The piece a `Range` header asks for, of a file of `size` bytes.
 *
 * - `null`: no header, or one this does not serve (another unit, several
 *   pieces at once); the whole file is the answer.
 * - `'unsatisfiable'`: a piece that starts past the end; the answer is 416.
 */
export function byteRange(header: string | null | undefined, size: number): IByteRange | 'unsatisfiable' | null {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return null;
  const [, from = '', to = ''] = match;
  if (!from && !to) return null;
  if (size <= 0) return 'unsatisfiable';

  // "bytes=-500": the last 500 bytes.
  if (!from) {
    const tail = Number(to);
    if (tail === 0) return 'unsatisfiable';
    return { start: Math.max(0, size - tail), end: size - 1 };
  }

  const start = Number(from);
  if (start >= size) return 'unsatisfiable';
  // "bytes=100-": to the end. A last byte past the end is the end.
  const end = to ? Math.min(Number(to), size - 1) : size - 1;
  if (end < start) return null;
  return { start, end };
}
