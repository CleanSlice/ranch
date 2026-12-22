import { MemoryGrowthGateway } from './__fixtures__/memoryGrowthGateway';
import {
  GrowthCollectorService,
  dayCounts,
  instantAt,
} from './growthCollector.service';
import type { GrowthSettings, IGrowthConnections } from './growthSettings';
import {
  GrowthSourceError,
  IGrowthSourceGateway,
  type ISiteQuery,
} from './growthSource.gateway';

const CONNECTIONS: IGrowthConnections = {
  github: { repo: 'example-org/example-repo', token: 'token' },
  site: {
    host: 'https://analytics.example.com',
    projectId: '1',
    apiKey: 'key',
    siteHost: 'example.com',
  },
  npm: { pkg: '@example/example-cli' },
  runAt: '00:40',
  label: { repo: 'example-org/example-repo', siteHost: 'example.com' },
};

class FakeSources extends IGrowthSourceGateway {
  stargazers = [
    '2026-12-21T09:00:00Z',
    '2026-12-21T22:30:00Z',
    '2026-12-22T10:00:00Z',
  ];
  failTraffic: GrowthSourceError | null = null;
  /** Lets a spec hold a collection open. */
  gate: Promise<void> = Promise.resolve();

  async stargazerDates() {
    await this.gate;
    return this.stargazers;
  }
  async trafficViews() {
    if (this.failTraffic) throw this.failTraffic;
    return [{ date: '2026-12-23', views: 700, uniques: 380 }];
  }
  async referrers() {
    return [{ referrer: 'example.com', count: 10, uniques: 5 }];
  }
  async siteDays(_q: ISiteQuery, from: string) {
    return [{ date: from, source: 'site' as const, visitors: 50 }];
  }
  async npmDays(_pkg: string, from: string) {
    return [{ date: from, downloads: 9 }];
  }
}

function setup(connections: IGrowthConnections = CONNECTIONS) {
  const gateway = new MemoryGrowthGateway();
  gateway.goal = {
    startDate: '2026-12-01',
    endDate: '2027-02-28',
    target: 1000,
    timeZone: 'Europe/Kyiv',
  };
  const sources = new FakeSources();
  const settings = {
    read: async () => connections,
  } as unknown as GrowthSettings;
  const collector = new GrowthCollectorService(gateway, settings, sources);
  return { gateway, sources, collector };
}

describe('GrowthCollectorService', () => {
  it('rebuilds star days in the goal zone, so their sum is the stargazer count', async () => {
    const { gateway, collector } = setup();
    await collector.collect('manual', gateway.now);
    const stars = await gateway.listDays(
      ['github_stars'],
      '0000-01-01',
      '9999-12-31',
    );
    // 22:30 UTC on the 21st is the 22nd in Kyiv.
    expect(stars).toEqual([
      { date: '2026-12-21', source: 'github_stars', stars: 1 },
      { date: '2026-12-22', source: 'github_stars', stars: 2 },
    ]);
    expect(stars.reduce((n, d) => n + (d.stars ?? 0), 0)).toBe(3);
  });

  it('keeps the other sources when one fails, and writes the failure in plain words', async () => {
    const { gateway, sources, collector } = setup();
    const retryAt = new Date('2026-12-24T11:00:00Z');
    sources.failTraffic = new GrowthSourceError('rate_limited', retryAt);
    await collector.collect('manual', gateway.now);
    const traffic = gateway.runs.find((r) => r.source === 'github_traffic');
    expect(traffic).toMatchObject({ ok: false, retryAt });
    expect(traffic?.error).toMatch(/Rate limited/);
    expect(
      gateway.runs
        .filter((r) => r.ok)
        .map((r) => r.source)
        .sort(),
    ).toEqual(['github_stars', 'npm', 'site']);
  });

  it('replaces a day collected twice instead of adding it', async () => {
    const { gateway, collector } = setup();
    await collector.collect('manual', gateway.now);
    await collector.collect('manual', gateway.now);
    const traffic = await gateway.listDays(
      ['github_traffic'],
      '2026-12-23',
      '2026-12-23',
    );
    expect(traffic).toHaveLength(1);
    expect(traffic[0].uniques).toBe(380);
  });

  it('stores a day GitHub left out of its 14 days as 0 visitors, not a gap (RANCH-98)', async () => {
    const { gateway, collector } = setup();
    await collector.collect('manual', gateway.now);
    const traffic = await gateway.listDays(
      ['github_traffic'],
      '0000-01-01',
      '9999-12-31',
    );
    expect(traffic).toHaveLength(14);
    expect(traffic.find((d) => d.date === '2026-12-23')?.uniques).toBe(380);
    expect(traffic.find((d) => d.date === '2026-12-22')?.uniques).toBe(0);
    expect(traffic.find((d) => d.date === '2026-12-11')?.uniques).toBe(0);
  });

  it('stores no figure for a day GitHub has not published, clearing an early 0 (RANCH-102)', async () => {
    const { gateway, collector } = setup();
    await gateway.upsertDays([
      { date: '2026-12-24', source: 'github_traffic', views: 0, uniques: 0 },
    ]);
    await collector.collect('manual', gateway.now);
    const [today] = await gateway.listDays(
      ['github_traffic'],
      '2026-12-24',
      '2026-12-24',
    );
    expect(today.uniques).toBeNull();
    expect(today.views).toBeNull();
  });

  it('runs one collection at a time', async () => {
    const { gateway, sources, collector } = setup();
    let release!: () => void;
    sources.gate = new Promise((r) => (release = r));
    expect(collector.start('manual')).toBe(true);
    expect(collector.isCollecting()).toBe(true);
    expect(collector.start('manual')).toBe(false);
    expect(await collector.collect('manual', gateway.now)).toBe(false);
    release();
    await new Promise((r) => setTimeout(r, 0));
  });

  it('collects only connected sources', async () => {
    const { gateway, collector } = setup({
      ...CONNECTIONS,
      site: null,
      npm: null,
      github: { repo: 'example-org/example-repo', token: null },
    });
    await collector.collect('manual', gateway.now);
    expect(gateway.runs.map((r) => r.source)).toEqual(['github_stars']);
  });

  it('runs the schedule once a day, after its time in the goal zone', async () => {
    const { gateway, collector } = setup();
    // 00:30 in Kyiv: before 00:40.
    expect(await collector.tick(new Date('2026-12-23T22:30:00Z'))).toBe(false);
    gateway.now = new Date('2026-12-23T22:45:00Z');
    expect(await collector.tick(gateway.now)).toBe(true);
    gateway.now = new Date('2026-12-24T08:00:00Z');
    expect(await collector.tick(gateway.now)).toBe(false);
  });

  it('closes a run its process left open', async () => {
    const { gateway, collector } = setup();
    gateway.now = new Date('2026-12-24T09:00:00Z');
    await gateway.startRun('npm', 'schedule');
    gateway.now = new Date('2026-12-24T10:00:00Z');
    await collector.collect('manual', gateway.now);
    expect(gateway.runs[0]).toMatchObject({
      ok: false,
      error: 'Interrupted: the API restarted.',
    });
  });
});

describe('time helpers', () => {
  it('finds the instant of a wall-clock time in a zone', () => {
    expect(instantAt('Europe/Kyiv', '2026-12-24', '00:40').toISOString()).toBe(
      '2026-12-23T22:40:00.000Z',
    );
    expect(instantAt('UTC', '2026-12-24', '00:40').toISOString()).toBe(
      '2026-12-24T00:40:00.000Z',
    );
  });

  it('counts stargazers per day', () => {
    expect(
      dayCounts(['2026-12-01T01:00:00Z', '2026-12-01T02:00:00Z'], 'UTC'),
    ).toEqual([{ date: '2026-12-01', source: 'github_stars', stars: 2 }]);
  });
});
