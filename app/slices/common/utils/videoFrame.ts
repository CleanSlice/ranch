/**
 * Where the landing's video player stands (RANCH-60): large in the middle of
 * the screen, or small in a corner where the visitor can move and size it.
 * Pure arithmetic; `landing/video/Provider.vue` measures the screen and writes
 * the box as styles.
 */

export interface IVideoBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface IVideoView {
  width: number;
  height: number;
}

/** The picture is 16:9; the box is the picture and the bar above it. */
export const VIDEO_RATIO = 16 / 9;
export const VIDEO_BAR = 40;
/** A mini player narrower than this has controls nobody can press. */
export const VIDEO_MINI_MIN = 220;
export const VIDEO_MINI_MAX = 720;
/** The mini player keeps this far from the screen's edge. */
export const VIDEO_EDGE = 12;
/** One press of an arrow key moves or sizes the mini player by this much. */
export const VIDEO_STEP = 24;

const PHONE = 720;

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

function heightFor(width: number): number {
  return Math.round(width / VIDEO_RATIO) + VIDEO_BAR;
}

/** The large player: as wide as the screen allows, whole in view, centred. */
export function videoModalBox(view: IVideoView): IVideoBox {
  const margin = view.width <= PHONE ? VIDEO_EDGE : 32;
  const byWidth = Math.min(1120, view.width - margin * 2);
  const byHeight = (view.height - margin * 2 - VIDEO_BAR) * VIDEO_RATIO;
  const width = Math.max(VIDEO_MINI_MIN, Math.floor(Math.min(byWidth, byHeight)));
  const height = heightFor(width);
  return {
    left: Math.round((view.width - width) / 2),
    top: Math.max(0, Math.round((view.height - height) / 2)),
    width,
    height,
  };
}

/** The widest a mini player may be on this screen. */
export function videoMiniMax(view: IVideoView): number {
  return Math.max(VIDEO_MINI_MIN, Math.min(VIDEO_MINI_MAX, view.width - VIDEO_EDGE * 2));
}

/** A mini player made to fit: its width within bounds, all of it on screen. */
export function clampVideoMini(box: IVideoBox, view: IVideoView): IVideoBox {
  const width = Math.round(clamp(box.width, VIDEO_MINI_MIN, videoMiniMax(view)));
  const height = heightFor(width);
  return {
    left: Math.round(clamp(box.left, VIDEO_EDGE, view.width - width - VIDEO_EDGE)),
    top: Math.round(clamp(box.top, VIDEO_EDGE, view.height - height - VIDEO_EDGE)),
    width,
    height,
  };
}

/**
 * Where the mini player first lands: the lower right corner, above the chat
 * bubble that lives there (its side, its gap and a little air).
 */
export function videoMiniDefault(view: IVideoView): IVideoBox {
  const phone = view.width <= PHONE;
  const width = phone ? VIDEO_MINI_MIN : 360;
  const gap = phone ? VIDEO_EDGE : 24;
  const clearance = phone ? 84 : 100;
  const height = heightFor(width);
  return clampVideoMini(
    { left: view.width - gap - width, top: view.height - clearance - height, width, height },
    view,
  );
}

export function moveVideoMini(box: IVideoBox, dx: number, dy: number, view: IVideoView): IVideoBox {
  return clampVideoMini({ ...box, left: box.left + dx, top: box.top + dy }, view);
}

/**
 * Sizes the mini player by `grow` pixels of width. The grip is on its upper
 * left corner, so the lower right corner is the one that stays put.
 */
export function resizeVideoMini(box: IVideoBox, grow: number, view: IVideoView): IVideoBox {
  const width = Math.round(clamp(box.width + grow, VIDEO_MINI_MIN, videoMiniMax(view)));
  const height = heightFor(width);
  return clampVideoMini(
    { left: box.left + box.width - width, top: box.top + box.height - height, width, height },
    view,
  );
}

/** A kept box, read back from storage: a box only if it has four numbers. */
export function parseVideoBox(raw: string | null): IVideoBox | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return null;
    const box = value as Record<string, unknown>;
    const sides = [box.left, box.top, box.width, box.height];
    if (!sides.every((side) => typeof side === 'number' && Number.isFinite(side))) return null;
    return { left: Number(box.left), top: Number(box.top), width: Number(box.width), height: Number(box.height) };
  } catch {
    return null;
  }
}
