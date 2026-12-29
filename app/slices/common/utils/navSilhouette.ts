/**
 * The site header's pill and the menu under it as one outline (RANCH-143).
 *
 * The menu is not a card below the pill: it grows out of it. Where it leaves
 * the pill's bottom edge the corner is hollow, and where it is flush with the
 * pill's end the pill's side simply runs on down. Between the two the corner
 * follows the room there is, so the outline flows while the menu travels.
 *
 * Arithmetic only; the component measures, calls this and draws the result.
 */
export interface INavShape {
  /** The pill. */
  width: number;
  height: number;
  /** The menu: where it starts along the pill, how wide it is, how far it has grown. */
  left: number;
  panel: number;
  drop: number;
}

/**
 * Where a menu stands for its button: from the button's edge, never past the
 * pill's end. Next to an end it goes flush with it: a step of a few pixels
 * there reads as a mistake.
 */
export function menuLeft(buttonLeft: number, panel: number, width: number, corner = 26): number {
  const last = Math.max(0, width - panel);
  if (buttonLeft < corner) return 0;
  return buttonLeft > last - corner ? last : buttonLeft;
}

/** One frame of an approach to a target: quick to start, soft to land, free to turn midway. */
export function approach(from: number, to: number, ms: number, settle = 62): number {
  const next = to + (from - to) * Math.exp(-ms / settle);
  return Math.abs(next - to) < 0.3 ? to : next;
}

export function navSilhouette({ width, height, left, panel, drop }: INavShape): string {
  const r = height / 2;
  const right = left + panel;
  const bottom = height + drop;
  const n = (value: number) => Number(value.toFixed(2));
  const arc = (radius: number, sweep: 0 | 1, x: number, y: number) =>
    `A${n(radius)} ${n(radius)} 0 0 ${sweep} ${n(x)} ${n(y)}`;
  // The hollow corner and the menu's own corner share the height there is.
  const own = Math.min(r, drop / 2);
  const side = (room: number) => {
    const flush = room < 1;
    return { flush, pill: Math.min(r, room / 2), hollow: Math.min(r, room / 2, drop / 2) };
  };
  const a = side(width - right);
  const b = side(left);

  const rightSide = a.flush
    ? [`V${n(bottom - r)}`, arc(r, 1, width - r, bottom)]
    : [
        `V${n(height - a.pill)}`,
        arc(a.pill, 1, width - a.pill, height),
        `H${n(right + a.hollow)}`,
        arc(a.hollow, 0, right, height + a.hollow),
        `V${n(bottom - own)}`,
        arc(own, 1, right - own, bottom),
      ];
  const leftSide = b.flush
    ? [`H${n(r)}`, arc(r, 1, 0, bottom - r)]
    : [
        `H${n(left + own)}`,
        arc(own, 1, left, bottom - own),
        `V${n(height + b.hollow)}`,
        arc(b.hollow, 0, left - b.hollow, height),
        `H${n(b.pill)}`,
        arc(b.pill, 1, 0, height - b.pill),
      ];
  return [
    `M${n(r)} 0H${n(width - r)}`,
    arc(r, 1, width, r),
    ...rightSide,
    ...leftSide,
    `V${n(r)}`,
    arc(r, 1, r, 0),
    'Z',
  ].join('');
}
