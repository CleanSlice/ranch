import {
  GITHUB_CLICK_PLACES,
  GROWTH_SOURCES,
  type GithubClicks,
  type GrowthPeriod,
  type GrowthSource,
  type IGrowthActivity,
  type IGrowthDay,
  type IGrowthGoal,
  type IGrowthReferrers,
  type IGrowthRun,
  type IGrowthWeekEntry,
} from './growth.types';
import type { IGrowthConnections } from './growthSettings';
import {
  addDays,
  carriedPlans,
  conversion,
  dayOfWeek,
  daysLeft,
  mondayOf,
  neededPerWeek,
  planToDate,
  statusOf,
  todayIn,
  weekIndexOf,
  weeksOf,
  type WeekStatus,
} from './weeks';

/**
 * The Growth page in one answer (contracts/api.md, `GET /growth`). Pure: the
 * service hands it the rows, the clock and the connections.
 *
 * `null` means "not collected or not connected", never zero (spec, edge
 * cases): a week before the first collection shows a dash, not 0.
 */

/** How many days the GitHub chart shows: GitHub keeps traffic for 14. */
export const CHART_DAYS = 14;
const TOP = 5;

export interface IGrowthPageInput {
  goal: IGrowthGoal | null;
  weeks: IGrowthWeekEntry[];
  /** Every `github_stars` day; the stars before the goal are counted from them. */
  starDays: IGrowthDay[];
  /** The other sources' days, from the first goal week (or 3 weeks back) to today. */
  days: IGrowthDay[];
  activities: IGrowthActivity[];
  referrers: IGrowthReferrers | null;
  runs: { latest: IGrowthRun[]; lastOk: IGrowthRun[] };
  connections: IGrowthConnections;
  period: GrowthPeriod;
  now: Date;
  collecting: boolean;
  nextRunAt: Date | null;
}

export interface IFigure {
  value: number | null;
  lastWeek: number | null;
}

export interface IGrowthTrackerRow {
  week: string;
  monday: string;
  sunday: string;
  plan: number | null;
  actual: number | null;
  gained: number | null;
  status: WeekStatus | null;
  ghUniques: number | null;
  conversion: number | null;
  siteVisitors: number | null;
  clicks: number | null;
  topSource: string | null;
  npm: number | null;
  note: string | null;
}

export interface IGrowthSourceState {
  source: GrowthSource;
  connected: boolean;
  lastOkAt: Date | null;
  failed: boolean;
  error: string | null;
  retryAt: Date | null;
}

export interface IGrowthPage {
  header: { repo: string | null; siteHost: string | null };
  goal: {
    startDate: string;
    endDate: string;
    target: number;
    timeZone: string;
    today: string;
    daysLeft: number;
    weeks: number;
  } | null;
  headline: {
    newStars: number;
    starsBefore: number;
    totalStars: number;
    planToDate: number;
    gap: number;
    neededPerWeek: number | null;
  } | null;
  thisWeek: {
    week: string;
    day: number;
    stars: number;
    plan: number;
    diff: number;
  } | null;
  /** GitHub visitors over the period (RANCH-103). */
  github: {
    uniques: number | null;
    /** The first and last day the sum covers; null when it covers none. */
    since: string | null;
    through: string | null;
    conversion: number | null;
    lastWeekConversion: number | null;
  } | null;
  figures: {
    siteVisitors: IFigure;
    githubClicks: IFigure;
    npmDownloads: IFigure;
    installCopied: IFigure;
    demoQuestions: IFigure;
  } | null;
  stars: {
    week: string;
    monday: string;
    plan: number;
    actual: number | null;
  }[];
  activities: (IGrowthActivity & { planned: boolean })[];
  days: { date: string; uniques: number | null; stars: number | null }[];
  funnel: {
    visitors: number | null;
    clicks: GithubClicks | null;
    newStars: number;
    videoOpened: number | null;
    videoFinished: number | null;
    demoQuestions: number | null;
    installCopied: number | null;
  } | null;
  githubReferrers: {
    asOf: string | null;
    rows: { name: string; uniques: number }[];
  };
  siteSources: { name: string; visitors: number }[];
  tracker: IGrowthTrackerRow[];
  sources: IGrowthSourceState[];
  nextRunAt: Date | null;
  collecting: boolean;
}

type DayField = Exclude<
  keyof IGrowthDay,
  'date' | 'source' | 'githubClicks' | 'sources'
>;

function inRange(d: IGrowthDay, from: string, to: string): boolean {
  return d.date >= from && d.date <= to;
}

/** The sum of a field over days in a range; null when no day in it has the field. */
function sum(
  days: IGrowthDay[],
  source: GrowthSource,
  field: DayField,
  from: string,
  to: string,
): number | null {
  let total: number | null = null;
  for (const d of days) {
    if (d.source !== source || !inRange(d, from, to)) continue;
    const v = d[field];
    if (typeof v === 'number') total = (total ?? 0) + v;
  }
  return total;
}

/** The days in a range GitHub gave visitors for, in order. */
function trafficDates(days: IGrowthDay[], from: string, to: string): string[] {
  return days
    .filter(
      (d) =>
        d.source === 'github_traffic' &&
        typeof d.uniques === 'number' &&
        inRange(d, from, to),
    )
    .map((d) => d.date)
    .sort();
}

/**
 * The share of visitors who starred. Only stars of days that have visitors
 * count: GitHub keeps 14 days and publishes late, and a day without visitors
 * would raise the share (RANCH-103).
 */
function starShare(
  starDays: IGrowthDay[],
  days: IGrowthDay[],
  from: string,
  to: string,
): number | null {
  const covered = new Set(trafficDates(days, from, to));
  return conversion(
    starsIn(
      starDays.filter((d) => covered.has(d.date)),
      from,
      to,
    ),
    sum(days, 'github_traffic', 'uniques', from, to),
  );
}

function clicksIn(
  days: IGrowthDay[],
  from: string,
  to: string,
): GithubClicks | null {
  let total: GithubClicks | null = null;
  for (const d of days) {
    if (d.source !== 'site' || !d.githubClicks || !inRange(d, from, to))
      continue;
    total ??= Object.fromEntries(
      GITHUB_CLICK_PLACES.map((p) => [p, 0]),
    ) as GithubClicks;
    for (const p of GITHUB_CLICK_PLACES) total[p] += d.githubClicks[p] ?? 0;
  }
  return total;
}

function clickTotal(clicks: GithubClicks | null): number | null {
  return clicks ? GITHUB_CLICK_PLACES.reduce((n, p) => n + clicks[p], 0) : null;
}

function sourcesIn(
  days: IGrowthDay[],
  from: string,
  to: string,
): { name: string; visitors: number }[] {
  const byName = new Map<string, number>();
  for (const d of days) {
    if (d.source !== 'site' || !d.sources || !inRange(d, from, to)) continue;
    for (const s of d.sources)
      byName.set(s.name, (byName.get(s.name) ?? 0) + s.visitors);
  }
  return [...byName]
    .map(([name, visitors]) => ({ name, visitors }))
    .sort((a, b) => b.visitors - a.visitors || a.name.localeCompare(b.name));
}

function starsIn(starDays: IGrowthDay[], from: string, to: string): number {
  return sum(starDays, 'github_stars', 'stars', from, to) ?? 0;
}

function connectedOf(source: GrowthSource, c: IGrowthConnections): boolean {
  switch (source) {
    case 'github_stars':
      return c.github !== null;
    case 'github_traffic':
      return c.github !== null && c.github.token !== null;
    case 'site':
      return c.site !== null;
    case 'npm':
      return c.npm !== null;
  }
}

function sourcesState(input: IGrowthPageInput): IGrowthSourceState[] {
  return GROWTH_SOURCES.map((source) => {
    const latest = input.runs.latest.find((r) => r.source === source) ?? null;
    const lastOk = input.runs.lastOk.find((r) => r.source === source) ?? null;
    const failed = latest?.ok === false;
    return {
      source,
      connected: connectedOf(source, input.connections),
      lastOkAt: lastOk?.finishedAt ?? null,
      failed,
      error: failed ? latest.error : null,
      retryAt: failed ? latest.retryAt : null,
    };
  });
}

export function buildGrowthPage(input: IGrowthPageInput): IGrowthPage {
  const { goal, starDays, days } = input;
  const base = {
    header: input.connections.label,
    sources: sourcesState(input),
    nextRunAt: input.nextRunAt,
    collecting: input.collecting,
  };
  if (!goal) {
    return {
      ...base,
      goal: null,
      headline: null,
      thisWeek: null,
      github: null,
      figures: null,
      stars: [],
      activities: [],
      days: [],
      funnel: null,
      githubReferrers: { asOf: null, rows: [] },
      siteSources: [],
      tracker: [],
    };
  }

  const today = todayIn(goal.timeZone, input.now);
  const weeks = weeksOf(goal);
  const entries = new Map(input.weeks.map((w) => [w.monday, w]));
  const carried = carriedPlans(
    weeks,
    new Map(input.weeks.map((w) => [w.monday, w.plan])),
  );
  const current = weekIndexOf(weeks, today);
  const lastDay = today < goal.endDate ? today : goal.endDate;

  const starsBefore = starsIn(
    starDays,
    '0000-01-01',
    addDays(goal.startDate, -1),
  );
  const newStars =
    today < goal.startDate ? 0 : starsIn(starDays, goal.startDate, lastDay);
  const plan = planToDate(weeks, carried, today);

  // The days of a week that count: inside the goal and not after today.
  const span = (monday: string, sunday: string) => ({
    from: monday < goal.startDate ? goal.startDate : monday,
    to: sunday < today ? sunday : today,
  });

  const tracker: IGrowthTrackerRow[] = weeks.map((w, i) => {
    const started = today >= w.monday;
    const { from, to } = span(w.monday, w.sunday);
    const actual = started ? starsIn(starDays, goal.startDate, to) : null;
    const gained = started ? starsIn(starDays, from, to) : null;
    const ghUniques = started
      ? sum(days, 'github_traffic', 'uniques', w.monday, to)
      : null;
    const entry = entries.get(w.monday);
    return {
      week: w.label,
      monday: w.monday,
      sunday: w.sunday,
      plan: entry?.plan ?? null,
      actual,
      gained,
      status: actual === null ? null : statusOf(w, actual, carried[i], today),
      ghUniques,
      conversion: started ? starShare(starDays, days, from, to) : null,
      siteVisitors: started
        ? sum(days, 'site', 'visitors', w.monday, to)
        : null,
      clicks: started ? clickTotal(clicksIn(days, w.monday, to)) : null,
      topSource: started
        ? (sourcesIn(days, w.monday, to)[0]?.name ?? null)
        : null,
      npm: started ? sum(days, 'npm', 'downloads', w.monday, to) : null,
      note: entry?.note ?? null,
    };
  });

  // This week and the one before it, whether or not they are inside the goal.
  const monday = mondayOf(today);
  const prevMonday = addDays(monday, -7);
  const prevSunday = addDays(monday, -1);
  const weekStars = starsIn(starDays, monday, today);

  const thisWeek =
    current === -1
      ? null
      : (() => {
          const weekPlan =
            carried[current] - (current > 0 ? carried[current - 1] : 0);
          return {
            week: weeks[current].label,
            day: dayOfWeek(today),
            stars: weekStars,
            plan: weekPlan,
            diff: weekStars - weekPlan,
          };
        })();

  // The period of the figures, GitHub visitors, the funnel and the site sources (FR-013).
  const from = input.period === 'week' ? monday : goal.startDate;
  const figure = (source: GrowthSource, field: DayField): IFigure => ({
    value: sum(days, source, field, from, today),
    lastWeek: sum(days, source, field, prevMonday, prevSunday),
  });
  const traffic = trafficDates(days, from, today);
  const periodClicks = clicksIn(days, from, today);

  const utcToday = todayIn('UTC', input.now);
  const chartDays = Array.from({ length: CHART_DAYS }, (_, i) => {
    const date = addDays(utcToday, i - (CHART_DAYS - 1));
    return {
      date,
      uniques: sum(days, 'github_traffic', 'uniques', date, date),
      stars: sum(starDays, 'github_stars', 'stars', date, date),
    };
  });

  return {
    ...base,
    goal: {
      ...goal,
      today,
      daysLeft: daysLeft(today, goal.endDate),
      weeks: weeks.length,
    },
    headline: {
      newStars,
      starsBefore,
      totalStars: starsBefore + newStars,
      planToDate: plan,
      gap: newStars - plan,
      neededPerWeek: neededPerWeek(goal.target, newStars, today, goal.endDate),
    },
    thisWeek,
    github: {
      uniques: sum(days, 'github_traffic', 'uniques', from, today),
      since: traffic[0] ?? null,
      through: traffic.at(-1) ?? null,
      conversion: starShare(starDays, days, from, today),
      lastWeekConversion: starShare(starDays, days, prevMonday, prevSunday),
    },
    figures: {
      siteVisitors: figure('site', 'visitors'),
      githubClicks: {
        value: clickTotal(periodClicks),
        lastWeek: clickTotal(clicksIn(days, prevMonday, prevSunday)),
      },
      npmDownloads: figure('npm', 'downloads'),
      installCopied: figure('site', 'installCopied'),
      demoQuestions: figure('site', 'demoQuestions'),
    },
    stars: weeks.map((w, i) => ({
      week: w.label,
      monday: w.monday,
      plan: carried[i],
      actual: tracker[i].actual,
    })),
    activities: input.activities.map((a) => ({
      ...a,
      planned: a.date > today,
    })),
    days: chartDays,
    funnel: {
      visitors: sum(days, 'site', 'visitors', from, today),
      clicks: periodClicks,
      newStars: starsIn(starDays, from, today),
      videoOpened: sum(days, 'site', 'videoOpened', from, today),
      videoFinished: sum(days, 'site', 'videoFinished', from, today),
      demoQuestions: sum(days, 'site', 'demoQuestions', from, today),
      installCopied: sum(days, 'site', 'installCopied', from, today),
    },
    githubReferrers: {
      asOf: input.referrers?.date ?? null,
      rows: (input.referrers?.rows ?? [])
        .slice()
        .sort((a, b) => b.uniques - a.uniques)
        .slice(0, TOP)
        .map((r) => ({ name: r.referrer, uniques: r.uniques })),
    },
    siteSources: sourcesIn(days, from, today).slice(0, TOP),
    tracker,
  };
}
