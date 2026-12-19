/**
 * The types a console shows from a blob address (RANCH-79).
 *
 * A console fetches stored bytes with its credential and hands them to the
 * browser as a blob address. A blob address carries the type and nothing
 * else: what the API said beside it (no sniffing, the sandbox policy, the
 * download disposition) does not travel, and a blob opened in a tab or a
 * frame is a page of the console's own origin. So the console decides by
 * the same explicit list the API sends by, never by a prefix such as
 * `image/` or `text/`: SVG is an image type and HTML is a text type, and
 * both are documents that run script.
 *
 * Anything off the list is offered as a download.
 *
 * TWIN: admin/slices/bridle/utils/viewableTypes.ts and
 * app/slices/bridle/utils/viewableTypes.ts are one file, byte for byte
 * (scripts/viewable-types-twin.test.ts). The API's list is
 * INLINE_SAFE_TYPES in api/src/slices/setup/browserContent/browserContent.ts.
 */

/** The one document type a browser shows in its own viewer. */
export const VIEWABLE_DOCUMENT_TYPE = 'application/pdf'

/** Images drawn with an `<img>`: raster formats only. */
export const VIEWABLE_IMAGE_TYPES: readonly string[] = [
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
]

/** Text a browser shows as text. */
export const VIEWABLE_TEXT_TYPES: readonly string[] = [
  'text/plain',
  'text/markdown',
  'text/csv',
]

/** Everything a console may open in a tab or a frame. */
export const VIEWABLE_TYPES: readonly string[] = [
  VIEWABLE_DOCUMENT_TYPE,
  ...VIEWABLE_IMAGE_TYPES,
  ...VIEWABLE_TEXT_TYPES,
]

/** A content type without its parameters, lower-cased. */
export function bareType(mimeType: string | null | undefined): string {
  return (mimeType ?? '').split(';')[0]?.trim().toLowerCase() ?? ''
}

/** Whether a blob of this type may be opened in a tab or a frame. */
export function isViewableType(mimeType: string | null | undefined): boolean {
  return VIEWABLE_TYPES.includes(bareType(mimeType))
}

/** Whether a blob of this type may be drawn with an `<img>`. */
export function isViewableImage(mimeType: string | null | undefined): boolean {
  return VIEWABLE_IMAGE_TYPES.includes(bareType(mimeType))
}

/** Whether a blob of this type may be read and shown as text. */
export function isViewableText(mimeType: string | null | undefined): boolean {
  return VIEWABLE_TEXT_TYPES.includes(bareType(mimeType))
}
