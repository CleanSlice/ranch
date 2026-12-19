import {
  VIEWABLE_DOCUMENT_TYPE,
  bareType,
  isViewableImage,
  isViewableText,
} from '#bridle/utils/viewableTypes';

/**
 * How the preview sheet shows a knowledge source (RANCH-79).
 *
 * A source is whatever somebody uploaded, and the sheet holds its bytes as a
 * blob of this console's origin. What may be shown from a blob address is
 * the explicit list in `#bridle/utils/viewableTypes`, decided by the type
 * the API answered with:
 *
 *  - `frame`: a PDF, in a frame that holds nothing else (its blob is typed
 *             application/pdf, so only the browser's PDF viewer reads it);
 *  - `image`: a raster image, drawn with an `<img>`;
 *  - `text`:  plain text, Markdown or CSV, read and shown as text.
 *
 * The API answers every other type as plain bytes. Some of those are still
 * text a person can read: an HTML page, an SVG, JSON, XML. The type recorded
 * on the source row says so, and such a source is shown as its source text,
 * which runs nothing. Everything else has no preview and is downloaded.
 */
export type PreviewKind = 'frame' | 'image' | 'text' | 'none';

/** Recorded types shown as their source text, never rendered. */
export const SOURCE_TEXT_TYPES: readonly string[] = [
  'text/html',
  'application/xhtml+xml',
  'image/svg+xml',
  'text/xml',
  'application/xml',
  'application/json',
  'application/csv',
];

/**
 * `answeredType` is the content type of the response; `recordedType` is the
 * type on the source row, used only to tell that plain bytes are readable
 * as text.
 */
export function previewKind(
  answeredType: string | null | undefined,
  recordedType?: string | null,
): PreviewKind {
  if (bareType(answeredType) === VIEWABLE_DOCUMENT_TYPE) return 'frame';
  if (isViewableImage(answeredType)) return 'image';
  if (isViewableText(answeredType)) return 'text';
  if (SOURCE_TEXT_TYPES.includes(bareType(recordedType))) return 'text';
  return 'none';
}
