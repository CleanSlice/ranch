import type { RepoLinkPlace } from '#common/utils/githubStars';

/**
 * Every named event the console sends (spec 047 FR-009, data-model.md).
 *
 * The list is closed on purpose: an event that is not here does not compile at
 * a call site and is dropped by `scrubEvent` if it is sent anyway. Adding one
 * is a code change a reviewer sees. Only `github_clicked` carries a property
 * (`place`, a fixed union); a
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
  // The landing page, for the admin Growth page's funnel (RANCH-89).
  'github_clicked',
  'video_opened',
  'video_finished',
  'demo_question_sent',
  'install_prompt_copied',
] as const;

export type AnalyticsEvents = (typeof ANALYTICS_EVENTS)[number];

/** Which landing link led to GitHub: a fixed place, never a free string. */
type GithubClickProps = { place: RepoLinkPlace };

export type AnalyticsEventProps = {
  [K in AnalyticsEvents]: K extends 'github_clicked' ? GithubClickProps : Record<string, never>;
};

const NAMES: ReadonlySet<string> = new Set(ANALYTICS_EVENTS);

export function isCatalogueEvent(name: string): name is AnalyticsEvents {
  return NAMES.has(name);
}
