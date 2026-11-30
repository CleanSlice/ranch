// Whether the console's indicators may move (CLEAN-285).
//
// Something that breathes beside text a person is reading has to be
// stoppable (WCAG 2.2.2): the system's "reduce motion" setting is honoured,
// and the console has a switch of its own for everybody else. This file is
// the rule; `composables/useMotionPref.ts` wires it to the browser.
//
// Pure on purpose: no `window`, so `bun test` runs it.

/** `localStorage` key. A view preference: it names no agent and no account. */
export const MOTION_KEY = 'ui:motion';

export type MotionStates = 'on' | 'off';

/** What was stored, if it is a choice this console understands. */
export function storedMotion(raw: string | null | undefined): MotionStates | null {
  return raw === 'on' || raw === 'off' ? raw : null;
}

/**
 * Motion is off when the person chose so; with no choice made, when their
 * system asks for less of it. A choice always wins over the system: someone
 * who turned motion back on meant it.
 */
export function motionState(
  stored: MotionStates | null,
  systemReduced: boolean,
): MotionStates {
  if (stored) return stored;
  return systemReduced ? 'off' : 'on';
}

/** The other state: what the switch sets when it is pressed. */
export function toggledMotion(current: MotionStates): MotionStates {
  return current === 'on' ? 'off' : 'on';
}
