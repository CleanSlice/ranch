/**
 * Geometry of the Growth charts (RANCH-89): plain SVG, so the numbers that
 * place a point live here and are tested, not in a template.
 */

/** The top of the axis: the next 1, 2, 2.5 or 5 × 10ⁿ at or above `max`. */
export function niceMax(max: number): number {
  if (!(max > 0)) return 1;
  const power = 10 ** Math.floor(Math.log10(max));
  for (const step of [1, 2, 2.5, 5, 10]) {
    if (step * power >= max) return step * power;
  }
  return 10 * power;
}

/** Evenly spaced axis values from 0 to `top`, `count` gaps. */
export function ticks(top: number, count = 4): number[] {
  return Array.from({ length: count + 1 }, (_, i) => (top / count) * i);
}

/** Days from Monday, 0–6, of a `YYYY-MM-DD` date (a calendar day, read in UTC). */
function weekday(ymd: string): number {
  return (new Date(`${ymd}T00:00:00Z`).getUTCDay() + 6) % 7;
}

/**
 * Where a date sits on the week axis, where week `i` is drawn at `i` and
 * stands for the end of that week: Sunday of week `i` is `i`, Monday is
 * `i - 6/7`. Before the first week is clamped to 0, after the last to the last.
 */
export function dateIndex(date: string, mondays: string[]): number {
  if (!mondays.length) return 0;
  let week = -1;
  for (let i = 0; i < mondays.length; i++) if (mondays[i] <= date) week = i;
  if (week < 0) return 0;
  const days = (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${mondays[week]}T00:00:00Z`)) / 86_400_000;
  if (days > 6) return mondays.length - 1;
  const index = week - 1 + (weekday(date) + 1) / 7;
  return Math.max(0, Math.min(mondays.length - 1, index));
}

/** An SVG path through the points, in order. */
export function linePath(points: { x: number; y: number }[]): string {
  return points.map((p, i) => `${i ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
}

/** Which side a tooltip opens on, so it stays inside the chart. */
export const tooltipSide = (x: number, width: number): 'left' | 'right' => (x > width / 2 ? 'left' : 'right');
