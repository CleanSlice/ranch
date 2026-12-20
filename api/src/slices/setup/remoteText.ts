/**
 * Text somebody outside this installation wrote, where it is shown to a
 * person or handed to the Ranch assistant (RANCH-79).
 *
 * The name on a fetched agent card, the answer of a server that refused, a
 * line a git server printed: each is written by the other side, and each
 * used to stand wherever a message had room for it. A start report line and
 * a refusal are read by the Owner and by the assistant through its tools,
 * so such text could put a sentence of its own in front of the facts, or
 * push the id and the host out of a line that is cut at a fixed length.
 *
 * The rule for a message that carries such text:
 *
 * - what this installation knows itself comes first (an id, a host, a
 *   status), and the remote text comes last;
 * - it stands in quotes, on one line, without control or formatting
 *   characters, and it cannot close its own quote;
 * - it is cut short, the mark of the cut included in the length.
 *
 * A message that can do without the text leaves it out: an address a
 * document named is told by its host, not repeated.
 */

/** A name somebody else gave a thing: a card, a row out of a manifest. */
export const REMOTE_NAME_CHARS = 40;

/**
 * What a server said when it refused: an error body, a line of git. Longer
 * than a name, because the first words of an answer are usually its code
 * and the reason is what follows; still one short line.
 */
export const REMOTE_ANSWER_CHARS = 120;

/** No host name in use is longer; a longer one is somebody's text. */
export const SHOWN_HOST_CHARS = 100;

/** A scheme is a few letters (`https:`, `ssh:`, `file:`). */
export const SHOWN_SCHEME_CHARS = 20;

const CUT_MARK = '…';

/**
 * Control characters (C0, DEL, C1), the line and paragraph separators, and
 * the formatting characters that change how a line reads without being seen
 * (zero-width marks, direction overrides and isolates, the byte order mark).
 */
function isUnseen(code: number): boolean {
  return (
    code < 0x20 ||
    (code >= 0x7f && code <= 0x9f) ||
    code === 0xad ||
    (code >= 0x200b && code <= 0x200f) ||
    (code >= 0x2028 && code <= 0x202e) ||
    (code >= 0x2060 && code <= 0x206f) ||
    code === 0xfeff
  );
}

/** A line break of any kind: it becomes a space, so two lines stay two words. */
function isBreak(code: number): boolean {
  return (
    code === 0x0a ||
    code === 0x0d ||
    code === 0x09 ||
    code === 0x0b ||
    code === 0x0c ||
    code === 0x85 ||
    code === 0x2028 ||
    code === 0x2029
  );
}

/**
 * One line of at most `max` characters out of `text`: breaks become spaces,
 * unseen characters are dropped, runs of spaces are one, and a text that was
 * cut ends with the mark of the cut. Empty for anything that is not text.
 */
export function cutRemoteText(
  text: unknown,
  max: number = REMOTE_NAME_CHARS,
): string {
  if (typeof text !== 'string' && typeof text !== 'number') return '';
  let line = '';
  for (const ch of String(text)) {
    const code = ch.codePointAt(0) ?? 0;
    if (isBreak(code)) line += ' ';
    else if (!isUnseen(code)) line += ch;
  }
  const chars = Array.from(line.replace(/\s+/g, ' ').trim());
  if (chars.length <= max) return chars.join('');
  return (
    chars
      .slice(0, Math.max(0, max - 1))
      .join('')
      .trimEnd() + CUT_MARK
  );
}

/**
 * `cutRemoteText` in double quotes, with every double quote inside it made
 * a single one, so the text cannot end its quote and go on as if the
 * message had said it. Empty (no quotes at all) when nothing is left: a
 * message leaves the whole clause out.
 */
export function quotedRemoteText(
  text: unknown,
  max: number = REMOTE_NAME_CHARS,
): string {
  const cut = cutRemoteText(text, max).replace(/"/g, "'");
  return cut ? `"${cut}"` : '';
}

/**
 * A host (with its port) as a message shows it. A host out of a parsed
 * address has no spaces or control characters, but nothing limits its
 * length, and a long one is a sentence with hyphens for spaces.
 */
export function shownHost(host: string): string {
  return cutRemoteText(host, SHOWN_HOST_CHARS);
}
