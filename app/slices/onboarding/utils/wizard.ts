// The rules of the first screens after signing up (RANCH-156). Pure on
// purpose: no Vue, no Nuxt aliases, so `bun test` runs it.

/** The way to a first agent. */
export const WIZARD_STEPS = ['account', 'template', 'agent', 'connect', 'launch'] as const;
/** The way of a person who cannot have an agent now: to the Ranch assistant. */
export const ASSISTANT_STEPS = ['account', 'assistant'] as const;

export type OnboardingStep =
  | (typeof WIZARD_STEPS)[number]
  | (typeof ASSISTANT_STEPS)[number];

/** Why the assistant stands in for a first agent. */
export type AssistantReason = 'no_room' | 'quota_reached' | 'quota_zero' | 'no_templates';

interface IOfferLike {
  canCreate: boolean;
  hasRoom: boolean;
  reason: Exclude<AssistantReason, 'no_room'> | null;
}

/**
 * Null: an agent can be made. What the account may do comes before room on
 * the cluster: a place that frees up changes nothing for a quota of 0.
 */
export function assistantReason(offer: IOfferLike | null | undefined): AssistantReason | null {
  if (!offer) return null;
  if (!offer.canCreate) return offer.reason ?? 'no_templates';
  return offer.hasRoom ? null : 'no_room';
}

/** Where stop `index` of `count` stands across the arc, in percent. */
export function stopX(index: number, count: number): number {
  return 10 + (index * 80) / Math.max(1, count - 1);
}

/** The arc's height at `x`, in pixels: `M0 60 Q50 8 100 60` of the drawing. */
export function arcY(x: number): number {
  return 34 + 26 * ((x - 50) / 50) ** 2;
}

function words(text: string): string[] {
  return text.trim().split(/\s+/).filter(Boolean);
}

/** Two letters for a node: of the first two words, or of the only one. */
export function initials(name: string, empty: string): string {
  const [one, two] = words(name);
  if (!one) return empty;
  // By code point, so an emoji is not cut in half.
  const letters = two ? [...one].slice(0, 1).concat([...two].slice(0, 1)) : [...one].slice(0, 2);
  return letters.join('').toUpperCase();
}

/**
 * The account's name as first name and the rest. Sign-up asks for no name and
 * the API fills in the start of the email: nobody has given that one yet.
 */
export function splitName(full: string, email = ''): { first: string; last: string } {
  const [first = '', ...rest] = full === email.split('@')[0] ? [] : words(full);
  return { first, last: rest.join(' ') };
}

/** The person's own words after whatever the template wrote about its reader. */
export function withAbout(content: string, about: string): string {
  return [content.trim(), about.trim()].filter(Boolean).join('\n\n');
}

/** Where satellite `index` of `count` stands, in pixels from the centre. */
export function satelliteAt(index: number, count: number): { x: number; y: number } {
  const angle = ((-50 + (index * 360) / Math.max(1, count)) * Math.PI) / 180;
  return { x: 113 * Math.cos(angle), y: 79 * Math.sin(angle) };
}
