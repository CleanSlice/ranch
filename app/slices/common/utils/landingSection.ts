// Which section of the landing page the reader is in (RANCH-41).
//
// The header lights the link of that section. The rule is one line drawn
// across the screen, a little under the floating header: the section that
// line crosses is the one being read. Over the hero, between two sections
// that are not linked, and below the last one, the line crosses none of
// them and no link is lit.
//
// It replaced an observer that only ever switched a link ON: a link stayed
// lit after its section was left, so the top of the page showed "How it
// works" highlighted over the hero.
//
// Pure on purpose: no DOM, so `bun test` runs it.

/** Where the reading line is, as a share of the screen's height. */
export const READING_LINE = 0.35;

/** A section as the screen has it now: its edges, measured from the top. */
export interface ISectionBox {
  id: string;
  top: number;
  bottom: number;
}

/**
 * The section the reading line crosses, or null. `boxes` are in the page's
 * order; when two touch at the line, the later one is the one just entered.
 */
export function sectionAtLine(
  boxes: readonly ISectionBox[],
  screenHeight: number,
): string | null {
  const line = screenHeight * READING_LINE;
  let found: string | null = null;
  for (let i = 0; i < boxes.length; i++) {
    const box = boxes[i];
    if (!box) continue;
    if (box.top <= line && box.bottom > line) found = box.id;
  }
  return found;
}
