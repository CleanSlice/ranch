/**
 * The agent whose launch the New agent page has already put on screen
 * (RANCH-73): the orbit in place on the left and the steps on the right. The
 * launch screen that follows reads it to draw the same column without
 * bringing it in again, and lets it go once it has. Null the rest of the time.
 */
export function useLaunchHandover() {
  return useState<string | null>('agent-launch-handover', () => null);
}
