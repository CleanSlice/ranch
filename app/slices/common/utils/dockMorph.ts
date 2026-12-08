/**
 * The landing's demo chat leaves the hero and lands in the corner as a bubble
 * (RANCH-47). This is the whole flight as arithmetic: where the panel is and
 * what it looks like for a given scroll position. No DOM here; the component
 * measures, calls these and writes the result as styles.
 */

/** The line under the page header: the flight starts when the panel reaches it. */
export const DOCK_START = 84;
/** How many pixels of scroll the flight takes. */
export const DOCK_TRAVEL = 380;
/** The panel never comes closer to a screen edge than this while it flies. */
const EDGE = 8;
/** Where the avatar sits in the panel's bar, and its side. */
const AVATAR_X = 20;
const AVATAR_Y = 16;
const AVATAR_SIDE = 40;
/** The panel's corner radius while it is a panel. */
const PANEL_RADIUS = 22;

export type DockPhases = 'docked' | 'flying' | 'bubble';

export interface IDockBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface IDockView {
  width: number;
  height: number;
  /** The bubble's diameter. */
  bubble: number;
  /** Its distance from the right and the bottom edge. */
  gap: number;
}

export interface IDockFrame {
  x: number;
  y: number;
  width: number;
  height: number;
  radius: number;
  /** The chat inside the panel: opacity, scale, and a lift in pixels. */
  contentOpacity: number;
  contentScale: number;
  contentLift: number;
  /** The glass gives way to the copper circle. */
  glassOpacity: number;
  copperOpacity: number;
  /** How hard the edge glows in flight: 0 at both ends. */
  flare: number;
  beamOpacity: number;
  glyphOpacity: number;
  glyphScale: number;
  /** The avatar, relative to the panel's top left corner. */
  avatarX: number;
  avatarY: number;
  avatarScale: number;
  avatarRadius: number;
}

function clamp(value: number, min = 0, max = 1): number {
  return Math.min(max, Math.max(min, value));
}
function lerp(from: number, to: number, t: number): number {
  return from + (to - from) * t;
}
/** Where `p` stands inside the stretch from `from` to `to`, as 0..1. */
function band(p: number, from: number, to: number): number {
  return clamp((p - from) / (to - from));
}
function easeInOut(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}
function easeOut(t: number): number {
  return 1 - Math.pow(1 - t, 3);
}
function easeIn(t: number): number {
  return t * t * t;
}

/**
 * How far the flight has gone, 0..1, from where the panel's place is on
 * screen. With motion reduced there is no flight: the panel stays in its
 * place until that has scrolled past the header, then the bubble is there.
 */
export function dockProgress(slotTop: number, slotBottom: number, reduced: boolean): number {
  if (reduced) return slotBottom < DOCK_START ? 1 : 0;
  return clamp((DOCK_START - slotTop) / DOCK_TRAVEL);
}

export function dockPhase(p: number): DockPhases {
  if (p <= 0) return 'docked';
  return p < 1 ? 'flying' : 'bubble';
}

/**
 * The panel at progress `p`. `slot` is the place it left, as it measures now;
 * at 1 only the view matters, which is what a page with no hero passes.
 */
export function dockFrame(p: number, slot: IDockBox, view: IDockView, reduced = false): IDockFrame {
  const { bubble, gap } = view;
  const bubbleX = view.width - gap - bubble;
  const bubbleY = view.height - gap - bubble;

  // An arc, not a diagonal: across first, then down into the corner.
  const across = easeOut(band(p, 0, 0.85));
  const down = easeIn(band(p, 0.05, 1));
  const width = lerp(slot.width, bubble, easeInOut(band(p, 0.08, 0.92)));
  const height = lerp(slot.height, bubble, easeInOut(band(p, 0, 0.8)));
  // The centre is what travels, so the shrinking box stays on screen.
  const centreX = lerp(slot.left + slot.width / 2, bubbleX + bubble / 2, across);
  const centreY = lerp(DOCK_START + slot.height / 2, bubbleY + bubble / 2, down);
  const x = clamp(centreX - width / 2, EDGE, Math.max(EDGE, view.width - width - EDGE));
  const y = Math.min(centreY - height / 2, view.height - height - EDGE);

  const radius = Math.min(
    lerp(PANEL_RADIUS, bubble / 2, easeInOut(band(p, 0.2, 0.9))),
    width / 2,
    height / 2,
  );

  // The avatar goes its own way: the bar, the centre of the circle, then a
  // small badge on the circle's lower left edge.
  const toCentre = easeInOut(band(p, 0.15, 0.7));
  const toBadge = easeInOut(band(p, 0.78, 1));
  const avatarX = lerp(lerp(AVATAR_X, (width - AVATAR_SIDE) / 2, toCentre), -6, toBadge);
  const avatarY = lerp(lerp(AVATAR_Y, (height - AVATAR_SIDE) / 2, toCentre), bubble - 18, toBadge);

  const fade = band(p, 0, 0.32);
  const melt = easeInOut(band(p, 0.5, 0.95));
  const glyph = band(p, 0.82, 1);

  return {
    x,
    y,
    width,
    height,
    radius,
    contentOpacity: 1 - easeOut(fade),
    contentScale: 1 - 0.05 * fade,
    contentLift: -10 * fade,
    glassOpacity: 1 - melt,
    copperOpacity: melt,
    flare: reduced ? 0 : Math.sin(Math.PI * band(p, 0.1, 1)) * 0.9,
    beamOpacity: 1 - band(p, 0.7, 0.95),
    glyphOpacity: easeOut(glyph),
    glyphScale: lerp(0.6, 1, glyph),
    avatarX,
    avatarY,
    avatarScale: lerp(1, 0.55, toBadge),
    avatarRadius: lerp(12, 99, toBadge),
  };
}

/**
 * Replies that came while the chat was out of sight: what the bubble's badge
 * counts. `before` and `now` are how many agent messages there were and are.
 */
export function unreadAfter(unread: number, before: number, now: number, away: boolean): number {
  if (!away) return 0;
  return now > before ? unread + (now - before) : unread;
}
