export type ShowcaseVideoModes = 'closed' | 'modal' | 'mini';

/**
 * The state of the landing's product video (RANCH-60): closed, large in the
 * middle of the screen, or folded into the mini player. One state for the
 * layout: the button in the agent block asks for it, the player in the layout
 * shows it, and it stays as it is while the visitor goes from page to page.
 */
export function useShowcaseVideo() {
  const mode = useState<ShowcaseVideoModes>('land-video-mode', () => 'closed');
  /** Asked for at least once: the player and its file are not loaded before. */
  const wanted = useState('land-video-wanted', () => false);

  function show() {
    wanted.value = true;
    mode.value = 'modal';
  }

  function fold() {
    if (mode.value === 'modal') mode.value = 'mini';
  }

  function hide() {
    mode.value = 'closed';
  }

  return { mode, wanted, show, fold, hide };
}
