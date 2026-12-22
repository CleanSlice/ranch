import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { IGrowthGateway } from './growth.gateway';
import type {
  GrowthRunTrigger,
  GrowthSource,
  IGrowthDay,
} from './growth.types';
import { GrowthSettings, type IGrowthConnections } from './growthSettings';
import {
  GrowthSourceError,
  IGrowthSourceGateway,
} from './growthSource.gateway';
import { addDays, clockIn, todayIn } from './weeks';

/**
 * Collects the Growth page's figures (RANCH-89, research R1 and R5): once a
 * night after `growth.run_at` in the goal's zone, and when an admin presses
 * Refresh now.
 *
 * The API is one process, so an in-memory flag keeps one collection at a
 * time; a run row left open by a crash stops counting as running after
 * STALE_RUN_MS. Each source runs alone: one that fails is written down and
 * the others carry on (FR-021).
 */

/** How often the schedule looks at the clock. A run within 10 minutes of its time changes no figure. */
const TICK_MS = 10 * 60_000;
/** An open run older than this died with its process; the longest collection takes seconds. */
const STALE_RUN_MS = 15 * 60_000;
/** Runs are kept this long: a month of nightly failures stays readable. */
const RUN_RETENTION_MS = 90 * 86_400_000;
/** GitHub keeps traffic for 14 days; analytics days are re-read for as long, to catch late events. */
const RECENT_DAYS = 14;
/** npm's counts settle a day or two late; a month re-read costs one call. */
const NPM_DAYS = 30;

export function dayCounts(instants: string[], zone: string): IGrowthDay[] {
  const byDay = new Map<string, number>();
  for (const at of instants) {
    const day = todayIn(zone, new Date(at));
    byDay.set(day, (byDay.get(day) ?? 0) + 1);
  }
  return [...byDay]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, stars]) => ({ date, source: 'github_stars', stars }));
}

/** The instant the wall clock in `zone` shows `hhmm` on `date`. */
export function instantAt(zone: string, date: string, hhmm: string): Date {
  const guess = Date.parse(`${date}T${hhmm}:00Z`);
  const wall = Date.parse(
    `${todayIn(zone, new Date(guess))}T${clockIn(zone, new Date(guess))}:00Z`,
  );
  return new Date(guess - (wall - guess));
}

@Injectable()
export class GrowthCollectorService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(GrowthCollectorService.name);
  private running = false;
  private timer?: ReturnType<typeof setInterval>;

  constructor(
    private readonly gateway: IGrowthGateway,
    private readonly settings: GrowthSettings,
    private readonly sources: IGrowthSourceGateway,
  ) {}

  onModuleInit(): void {
    this.timer = setInterval(() => {
      this.tick(new Date()).catch((e) =>
        this.logger.warn(`growth schedule: ${String(e)}`),
      );
    }, TICK_MS);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  isCollecting(): boolean {
    return this.running;
  }

  /** Starts a collection without waiting for it. False when one is already running. */
  start(trigger: GrowthRunTrigger): boolean {
    if (this.running) return false;
    this.collect(trigger).catch((e) =>
      this.logger.warn(`growth collect: ${String(e)}`),
    );
    return true;
  }

  /** The schedule: runs once a day, after `run_at` in the goal's zone. */
  async tick(now: Date): Promise<boolean> {
    if (this.running) return false;
    const [goal, connections, last] = await Promise.all([
      this.gateway.getGoal(),
      this.settings.read(),
      this.gateway.lastScheduledRun(),
    ]);
    const zone = goal?.timeZone ?? 'UTC';
    const today = todayIn(zone, now);
    if (clockIn(zone, now) < connections.runAt) return false;
    if (last && todayIn(zone, last.startedAt) === today) return false;
    return this.collect('schedule', now);
  }

  /** When the schedule runs next, or null when nothing is connected. */
  async nextRunAt(now: Date): Promise<Date | null> {
    const [goal, connections, last] = await Promise.all([
      this.gateway.getGoal(),
      this.settings.read(),
      this.gateway.lastScheduledRun(),
    ]);
    if (!connections.github && !connections.site && !connections.npm)
      return null;
    const zone = goal?.timeZone ?? 'UTC';
    const today = todayIn(zone, now);
    const doneToday = last !== null && todayIn(zone, last.startedAt) === today;
    const at = instantAt(
      zone,
      doneToday ? addDays(today, 1) : today,
      connections.runAt,
    );
    // Due and not done yet: the next tick takes it.
    return at < now ? new Date(now.getTime() + TICK_MS) : at;
  }

  async collect(
    trigger: GrowthRunTrigger,
    now: Date = new Date(),
  ): Promise<boolean> {
    if (this.running) return false;
    this.running = true;
    try {
      await this.closeStaleRuns(now);
      const [goal, connections] = await Promise.all([
        this.gateway.getGoal(),
        this.settings.read(),
      ]);
      const zone = goal?.timeZone ?? 'UTC';
      for (const [source, work] of this.plan(connections, zone, now)) {
        await this.runOne(source, trigger, work);
      }
      await this.gateway.pruneRuns(new Date(now.getTime() - RUN_RETENTION_MS));
      return true;
    } finally {
      this.running = false;
    }
  }

  private plan(
    c: IGrowthConnections,
    zone: string,
    now: Date,
  ): [GrowthSource, () => Promise<void>][] {
    const work: [GrowthSource, () => Promise<void>][] = [];
    const today = todayIn(zone, now);
    if (c.github) {
      const { repo, token } = c.github;
      work.push([
        'github_stars',
        async () => {
          const dates = await this.sources.stargazerDates(repo, token);
          await this.gateway.replaceSource(
            'github_stars',
            dayCounts(dates, zone),
          );
        },
      ]);
      if (token) {
        work.push([
          'github_traffic',
          async () => {
            const [views, referrers] = await Promise.all([
              this.sources.trafficViews(repo, token),
              this.sources.referrers(repo, token),
            ]);
            const utcToday = todayIn('UTC', now);
            await this.gateway.upsertDays(
              withQuietDays(views, utcToday).map((v) => ({
                date: v.date,
                source: 'github_traffic',
                views: v.views,
                uniques: v.uniques,
              })),
            );
            await this.gateway.putReferrers({
              date: utcToday,
              rows: referrers,
            });
          },
        ]);
      }
    }
    if (c.site) {
      const query = { ...c.site, timeZone: zone };
      work.push([
        'site',
        async () => {
          const days = await this.sources.siteDays(
            query,
            addDays(today, -(RECENT_DAYS - 1)),
            today,
          );
          await this.gateway.upsertDays(days);
        },
      ]);
    }
    if (c.npm) {
      const { pkg } = c.npm;
      work.push([
        'npm',
        async () => {
          const days = await this.sources.npmDays(
            pkg,
            addDays(today, -(NPM_DAYS - 1)),
            today,
          );
          await this.gateway.upsertDays(
            days.map((d) => ({
              date: d.date,
              source: 'npm',
              downloads: d.downloads,
            })),
          );
        },
      ]);
    }
    return work;
  }

  private async runOne(
    source: GrowthSource,
    trigger: GrowthRunTrigger,
    work: () => Promise<void>,
  ): Promise<void> {
    const run = await this.gateway.startRun(source, trigger);
    try {
      await work();
      await this.gateway.finishRun(run.id, { ok: true });
    } catch (e) {
      const known = e instanceof GrowthSourceError;
      if (!known) this.logger.warn(`growth ${source}: ${String(e)}`);
      await this.gateway.finishRun(run.id, {
        ok: false,
        // Plain words only: an unknown error's text may quote a response.
        error: known ? e.message : 'Collection failed; see the API log.',
        retryAt: known ? e.retryAt : null,
      });
    }
  }

  private async closeStaleRuns(now: Date): Promise<void> {
    for (const run of await this.gateway.openRuns()) {
      if (now.getTime() - run.startedAt.getTime() > STALE_RUN_MS) {
        await this.gateway.finishRun(run.id, {
          ok: false,
          error: 'Interrupted: the API restarted.',
        });
      }
    }
  }
}

/** GitHub's traffic answer covers the last 14 days, in UTC. */
const TRAFFIC_DAYS = 14;

/** GitHub publishes a day late: today and yesterday may still be missing. */
const UNPUBLISHED_DAYS = 2;

type TrafficDay = { date: string; views: number; uniques: number };
type StoredTrafficDay = {
  date: string;
  views: number | null;
  uniques: number | null;
};

/**
 * GitHub leaves out the days nobody visited. Inside its window such a day is
 * a 0, not a gap (RANCH-98). The newest days are left out before GitHub has
 * counted them too: those are stored without a figure, which also clears a 0
 * written too early (RANCH-102).
 */
export function withQuietDays(
  views: TrafficDay[],
  utcToday: string,
): StoredTrafficDay[] {
  const seen = new Set(views.map((v) => v.date));
  const quiet: StoredTrafficDay[] = [];
  for (let i = 0; i < TRAFFIC_DAYS; i++) {
    const date = addDays(utcToday, -i);
    const figure = i < UNPUBLISHED_DAYS ? null : 0;
    if (!seen.has(date)) quiet.push({ date, views: figure, uniques: figure });
  }
  return [...views, ...quiet];
}
