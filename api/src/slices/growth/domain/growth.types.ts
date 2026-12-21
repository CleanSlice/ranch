/**
 * The growth slice's own words (RANCH-89, spec 051, data-model.md).
 *
 * A date is a calendar date, `YYYY-MM-DD`. A GitHub traffic day is a UTC
 * day, every other day is a day in the goal's zone; they are compared as
 * dates and never converted to instants.
 */

export const GROWTH_SOURCES = [
  'github_stars',
  'github_traffic',
  'site',
  'npm',
] as const;
export type GrowthSource = (typeof GROWTH_SOURCES)[number];

export const GROWTH_CHANNELS = [
  'hacker_news',
  'reddit',
  'product_hunt',
  'telegram',
  'newsletter',
  'article',
  'release',
  'youtube',
  'x_linkedin',
  'other',
] as const;
export type GrowthChannel = (typeof GROWTH_CHANNELS)[number];

/** Where on the site a link to the repository stands (the app's `RepoLinkPlace`). */
export const GITHUB_CLICK_PLACES = [
  'hero',
  'header',
  'closing',
  'footer',
  'menu',
] as const;
export type GithubClickPlace = (typeof GITHUB_CLICK_PLACES)[number];
export type GithubClicks = Record<GithubClickPlace, number>;

export type GrowthRunTrigger = 'schedule' | 'manual';

export const GROWTH_PERIODS = ['week', 'goal'] as const;
export type GrowthPeriod = (typeof GROWTH_PERIODS)[number];

export interface IGrowthGoal {
  startDate: string;
  endDate: string;
  target: number;
  timeZone: string;
}

export interface IGrowthWeekEntry {
  monday: string;
  plan: number | null;
  note: string | null;
  updatedAt: Date;
}

export interface ISourceCount {
  name: string;
  visitors: number;
}

/** One day of one source. Only the fields of that source are set. */
export interface IGrowthDay {
  date: string;
  source: GrowthSource;
  stars?: number | null;
  views?: number | null;
  uniques?: number | null;
  visitors?: number | null;
  githubClicks?: GithubClicks | null;
  videoOpened?: number | null;
  videoFinished?: number | null;
  demoQuestions?: number | null;
  installCopied?: number | null;
  sources?: ISourceCount[] | null;
  downloads?: number | null;
}

export interface IReferrer {
  referrer: string;
  count: number;
  uniques: number;
}

export interface IGrowthReferrers {
  date: string;
  rows: IReferrer[];
}

export interface IGrowthActivity {
  id: string;
  date: string;
  channel: GrowthChannel;
  link: string | null;
  note: string;
}

export interface IGrowthActivityInput {
  date: string;
  channel: GrowthChannel;
  link?: string | null;
  note?: string;
}

export interface IGrowthRun {
  id: string;
  source: GrowthSource;
  trigger: GrowthRunTrigger;
  startedAt: Date;
  finishedAt: Date | null;
  ok: boolean | null;
  error: string | null;
  retryAt: Date | null;
}
