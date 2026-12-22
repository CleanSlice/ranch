import type { IGrowthDay, IGrowthRun } from './growth.types';
import { buildGrowthPage, type IGrowthPageInput } from './growthPage';
import type { IGrowthConnections } from './growthSettings';

// The design's numbers: a goal of 1 000 from 1 Dec to 28 Feb in Europe/Kyiv,
// 4 stars before it, 2 / 12 / 36 / 140 in W1–W4, today Thursday 24 Dec.
const NOW = new Date('2026-12-24T10:00:00Z');

const star = (date: string, stars: number): IGrowthDay => ({
  date,
  source: 'github_stars',
  stars,
});
const STAR_DAYS = [
  star('2026-11-20', 4),
  star('2026-12-03', 2),
  star('2026-12-09', 12),
  star('2026-12-16', 36),
  star('2026-12-21', 40),
  star('2026-12-22', 48),
  star('2026-12-23', 30),
  star('2026-12-24', 22),
];

const traffic = (date: string, uniques: number): IGrowthDay => ({
  date,
  source: 'github_traffic',
  uniques,
  views: uniques * 2,
});

const CONNECTED: IGrowthConnections = {
  github: { repo: 'example-org/example-repo', token: 'secret-token' },
  site: null,
  npm: { pkg: '@example/example-cli' },
  runAt: '00:40',
  label: { repo: 'example-org/example-repo', siteHost: null },
};

function input(over: Partial<IGrowthPageInput> = {}): IGrowthPageInput {
  return {
    goal: {
      startDate: '2026-12-01',
      endDate: '2027-02-28',
      target: 1000,
      timeZone: 'Europe/Kyiv',
    },
    weeks: [
      { monday: '2026-11-30', plan: 0, note: null, updatedAt: NOW },
      { monday: '2026-12-07', plan: 10, note: null, updatedAt: NOW },
      { monday: '2026-12-14', plan: 30, note: 'Apache-2.0', updatedAt: NOW },
      { monday: '2026-12-21', plan: 150, note: null, updatedAt: NOW },
    ],
    starDays: STAR_DAYS,
    days: [
      traffic('2026-12-14', 400),
      traffic('2026-12-20', 200),
      traffic('2026-12-21', 160),
      traffic('2026-12-22', 410),
      traffic('2026-12-23', 380),
      traffic('2026-12-24', 220),
      { date: '2026-12-22', source: 'npm', downloads: 100 },
    ],
    activities: [
      {
        id: 'a1',
        date: '2026-12-21',
        channel: 'telegram',
        link: null,
        note: 'A post',
      },
      {
        id: 'a2',
        date: '2027-01-11',
        channel: 'hacker_news',
        link: null,
        note: 'Show HN',
      },
    ],
    referrers: {
      date: '2026-12-24',
      rows: [
        { referrer: 'example.com', count: 900, uniques: 388 },
        { referrer: 'github.com', count: 200, uniques: 96 },
      ],
    },
    runs: { latest: [], lastOk: [] },
    connections: CONNECTED,
    period: 'week',
    now: NOW,
    collecting: false,
    nextRunAt: null,
    ...over,
  };
}

describe('buildGrowthPage', () => {
  it('answers the headline the design shows', () => {
    const page = buildGrowthPage(input());
    expect(page.headline).toEqual({
      newStars: 190,
      starsBefore: 4,
      totalStars: 194,
      planToDate: 150,
      gap: 40,
      neededPerWeek: 86,
    });
    expect(page.goal).toMatchObject({
      today: '2026-12-24',
      daysLeft: 66,
      weeks: 13,
    });
    expect(page.thisWeek).toEqual({
      week: 'W4',
      day: 4,
      stars: 140,
      plan: 120,
      diff: 20,
    });
  });

  it('divides this week’s stars by the sum of daily GitHub visitors', () => {
    const page = buildGrowthPage(input({ period: 'week' }));
    expect(page.github?.uniques).toBe(1170);
    expect(page.github?.conversion).toBeCloseTo(140 / 1170, 6);
    expect(page.github?.since).toBe('2026-12-21');
    expect(page.github?.through).toBe('2026-12-24');
  });

  it('counts GitHub visitors since the goal start when the period is the goal (RANCH-103)', () => {
    const page = buildGrowthPage(input({ period: 'goal' }));
    expect(page.github?.uniques).toBe(400 + 200 + 1170);
    expect(page.github?.since).toBe('2026-12-14');
    expect(page.github?.through).toBe('2026-12-24');
  });

  it('leaves stars of days without visitors out of the share (RANCH-103)', () => {
    const base = input({ period: 'goal' });
    const page = buildGrowthPage({
      ...base,
      starDays: [
        { date: '2026-12-02', source: 'github_stars', stars: 50 },
        { date: '2026-12-21', source: 'github_stars', stars: 8 },
      ],
      days: [traffic('2026-12-21', 100)],
    });
    expect(page.headline?.newStars).toBe(58);
    expect(page.github?.conversion).toBeCloseTo(0.08, 6);
    expect(page.tracker[0].conversion).toBeNull();
    expect(page.tracker[3].conversion).toBeCloseTo(0.08, 6);
  });

  it('has no visitors, not 0, while GitHub has published no day of the week (RANCH-102)', () => {
    const base = input({ period: 'week' });
    const unpublished = (d: IGrowthDay) =>
      d.source === 'github_traffic' && d.date >= '2026-12-21';
    const page = buildGrowthPage({
      ...base,
      days: base.days.map((d) =>
        unpublished(d) ? { ...d, views: null, uniques: null } : d,
      ),
    });
    expect(page.github).toMatchObject({
      uniques: null,
      since: null,
      through: null,
      conversion: null,
    });
  });

  it('fills the tracker: statuses, dashes before collection, nothing in the future', () => {
    const { tracker } = buildGrowthPage(input());
    expect(tracker).toHaveLength(13);
    expect(tracker[0]).toMatchObject({
      actual: 2,
      gained: 2,
      status: 'on_track',
      ghUniques: null,
    });
    expect(tracker[2]).toMatchObject({
      actual: 50,
      gained: 36,
      status: 'on_track',
      note: 'Apache-2.0',
    });
    expect(tracker[3]).toMatchObject({
      actual: 190,
      gained: 140,
      status: 'in_progress',
      ghUniques: 1170,
    });
    expect(tracker[4]).toMatchObject({
      plan: null,
      actual: null,
      status: null,
      npm: null,
    });
  });

  it('marks activities after today as planned', () => {
    const { activities } = buildGrowthPage(input());
    expect(activities.map((a) => a.planned)).toEqual([false, true]);
  });

  it('keeps a source that was never collected as null, not zero', () => {
    const page = buildGrowthPage(input());
    expect(page.figures?.siteVisitors).toEqual({ value: null, lastWeek: null });
    expect(page.figures?.npmDownloads.value).toBe(100);
    expect(page.funnel?.visitors).toBeNull();
  });

  it('shows 14 UTC days, oldest first', () => {
    const { days } = buildGrowthPage(input());
    expect(days).toHaveLength(14);
    expect(days[0].date).toBe('2026-12-11');
    expect(days[13]).toEqual({ date: '2026-12-24', uniques: 220, stars: 22 });
  });

  it('lists referrers by unique visitors', () => {
    const { githubReferrers } = buildGrowthPage(input());
    expect(githubReferrers.rows[0]).toEqual({
      name: 'example.com',
      uniques: 388,
    });
  });

  it('asks for a goal when there is none', () => {
    const page = buildGrowthPage(input({ goal: null }));
    expect(page.goal).toBeNull();
    expect(page.headline).toBeNull();
    expect(page.tracker).toEqual([]);
  });

  it('reports each source: not connected, failed with its last good time', () => {
    const okAt = new Date('2026-12-23T22:43:00Z');
    const run = (over: Partial<IGrowthRun>): IGrowthRun => ({
      id: 'r',
      source: 'npm',
      trigger: 'schedule',
      startedAt: okAt,
      finishedAt: okAt,
      ok: true,
      error: null,
      retryAt: null,
      ...over,
    });
    const page = buildGrowthPage(
      input({
        runs: {
          latest: [run({ ok: false, error: 'npm did not answer' })],
          lastOk: [run({})],
        },
      }),
    );
    const npm = page.sources.find((s) => s.source === 'npm');
    expect(npm).toMatchObject({
      connected: true,
      failed: true,
      error: 'npm did not answer',
      lastOkAt: okAt,
    });
    expect(page.sources.find((s) => s.source === 'site')?.connected).toBe(
      false,
    );
  });

  it('never puts a token in the answer', () => {
    expect(JSON.stringify(buildGrowthPage(input()))).not.toContain(
      'secret-token',
    );
  });
});
