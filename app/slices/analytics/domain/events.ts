/**
 * Every named event the console sends (spec 047 FR-009, data-model.md).
 *
 * The list is closed on purpose: an event that is not here does not compile at
 * a call site and is dropped by `scrubEvent` if it is sent anyway. Adding one
 * is a code change a reviewer sees. No event carries properties in v1; a
 * property added later is a boolean or a union of fixed strings, never a free
 * `string`, so that text a person wrote can never travel in it (FR-010).
 */
export const ANALYTICS_EVENTS = [
  'signup_viewed',
  'signup_submitted',
  'signup_completed',
  'login_completed',
  'chat_started',
  'agent_created',
  'agent_shared',
  'agent_pinned',
] as const;

export type AnalyticsEvents = (typeof ANALYTICS_EVENTS)[number];

export type AnalyticsEventProps = { [K in AnalyticsEvents]: Record<string, never> };

const NAMES: ReadonlySet<string> = new Set(ANALYTICS_EVENTS);

export function isCatalogueEvent(name: string): name is AnalyticsEvents {
  return NAMES.has(name);
}
