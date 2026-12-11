/**
 * Where the first launch screen draws its orbit (RANCH-70), so the create
 * page can move its preview there before it hands over: the two orbits meet,
 * and the change of page is not seen.
 *
 * The numbers are `launch/FirstLaunch.vue`'s layout at the `lg` width and up:
 * a container of at most 1180 px with 32 px of padding, a 420 px column on
 * the right and 48 px between; the orbit is square, at most 560 px, centred
 * in the left column, and the grid centres it in the height below the top
 * bar (`top`). Change them together.
 */
export const LAUNCH_LAYOUT = {
  maxWidth: 1180,
  padding: 32,
  side: 420,
  gap: 48,
  orbitMax: 560,
} as const;

export function launchOrbitBox(
  viewportWidth: number,
  viewportHeight: number,
  top: number,
): { cx: number; cy: number; size: number } {
  const { maxWidth, padding, side, gap, orbitMax } = LAUNCH_LAYOUT;
  const container = Math.min(viewportWidth, maxWidth);
  const left = (viewportWidth - container) / 2 + padding;
  const column = container - padding * 2 - gap - side;
  return {
    cx: left + column / 2,
    cy: top + (viewportHeight - top) / 2,
    size: Math.max(0, Math.min(orbitMax, column)),
  };
}
