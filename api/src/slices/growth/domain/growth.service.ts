import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { IGrowthGateway } from './growth.gateway';
import {
  GROWTH_CHANNELS,
  type GrowthPeriod,
  type IGrowthActivity,
  type IGrowthActivityInput,
  type IGrowthGoal,
} from './growth.types';
import { GrowthCollectorService } from './growthCollector.service';
import {
  buildGrowthPage,
  type IGrowthPage,
  type IGrowthTrackerRow,
} from './growthPage';
import { GrowthSettings } from './growthSettings';
import {
  addDays,
  isDate,
  isMonday,
  isTimeZone,
  mondayOf,
  todayIn,
  weeksOf,
} from './weeks';

/** How far back the non-star days are read: the previous week and the 14-day chart need three weeks. */
const RECENT_DAYS = 21;
export const NOTE_MAX = 500;
export const ACTIVITY_NOTE_MAX = 300;
export const LINK_MAX = 500;

/**
 * Everything the Growth page and the agent's tools do (RANCH-89). The rules
 * of a valid goal, week and activity live here once, so the console and
 * the chat refuse the same things.
 */
@Injectable()
export class GrowthService {
  constructor(
    private readonly gateway: IGrowthGateway,
    private readonly settings: GrowthSettings,
    private readonly collector: GrowthCollectorService,
  ) {}

  async page(
    period: GrowthPeriod,
    now: Date = new Date(),
  ): Promise<IGrowthPage> {
    const goal = await this.gateway.getGoal();
    const today = todayIn(goal?.timeZone ?? 'UTC', now);
    const recent = addDays(today, -RECENT_DAYS);
    const from =
      goal && mondayOf(goal.startDate) < recent
        ? mondayOf(goal.startDate)
        : recent;
    const [
      weeks,
      starDays,
      days,
      activities,
      referrers,
      runs,
      connections,
      nextRunAt,
    ] = await Promise.all([
      this.gateway.listWeeks(),
      this.gateway.listDays(['github_stars'], '0000-01-01', '9999-12-31'),
      this.gateway.listDays(
        ['github_traffic', 'site', 'npm'],
        from,
        '9999-12-31',
      ),
      this.gateway.listActivities(),
      this.gateway.latestReferrers(),
      this.gateway.latestRuns(),
      this.settings.read(),
      this.collector.nextRunAt(now),
    ]);
    return buildGrowthPage({
      goal,
      weeks,
      starDays,
      days,
      activities,
      referrers,
      runs,
      connections,
      period,
      now,
      collecting: this.collector.isCollecting(),
      nextRunAt,
    });
  }

  async putGoal(goal: IGrowthGoal, by: string | null): Promise<void> {
    if (
      !isDate(goal.startDate) ||
      !isDate(goal.endDate) ||
      goal.endDate <= goal.startDate
    ) {
      throw new BadRequestException(
        'The end date must be a date after the start date.',
      );
    }
    if (!Number.isInteger(goal.target) || goal.target < 1) {
      throw new BadRequestException(
        'The target must be a whole number of 1 or more.',
      );
    }
    if (!isTimeZone(goal.timeZone)) {
      throw new BadRequestException('The time zone is not a known IANA name.');
    }
    await this.gateway.putGoal(goal, by);
  }

  async patchWeek(
    monday: string,
    patch: { plan?: number | null; note?: string | null },
    by: string | null,
  ): Promise<IGrowthTrackerRow> {
    if (!isMonday(monday))
      throw new BadRequestException('A week is named by its Monday.');
    const { plan, note } = patch;
    if (
      plan !== undefined &&
      plan !== null &&
      !(Number.isInteger(plan) && plan >= 0)
    ) {
      throw new BadRequestException('A plan is a whole number of 0 or more.');
    }
    if (typeof note === 'string' && note.length > NOTE_MAX) {
      throw new BadRequestException(
        `A note is at most ${NOTE_MAX} characters.`,
      );
    }
    const clean = {
      ...(plan !== undefined ? { plan } : {}),
      ...(note !== undefined
        ? { note: note?.trim() ? note.trim() : null }
        : {}),
    };
    await this.gateway.patchWeek(monday, clean, by);
    const page = await this.page('goal');
    const row = page.tracker.find((r) => r.monday === monday);
    if (!row)
      throw new BadRequestException('That week is not inside the goal.');
    return row;
  }

  async addActivity(
    input: IGrowthActivityInput,
    by: string | null,
  ): Promise<IGrowthActivity> {
    return this.gateway.createActivity(this.checkActivity(input), by);
  }

  async updateActivity(
    id: string,
    patch: Partial<IGrowthActivityInput>,
  ): Promise<IGrowthActivity> {
    const old = await this.gateway.getActivity(id);
    if (!old) throw new NotFoundException('No such activity.');
    const next = this.checkActivity({ ...old, ...patch });
    return this.gateway.updateActivity(id, next);
  }

  async removeActivity(id: string): Promise<void> {
    if (!(await this.gateway.getActivity(id)))
      throw new NotFoundException('No such activity.');
    await this.gateway.removeActivity(id);
  }

  /** Starts a manual collection; false while one is running. */
  collect(): boolean {
    return this.collector.start('manual');
  }

  /** Today in the goal's zone, for an activity logged without a date. */
  async today(now: Date = new Date()): Promise<string> {
    const goal = await this.gateway.getGoal();
    return todayIn(goal?.timeZone ?? 'UTC', now);
  }

  async csv(): Promise<{ rows: IGrowthTrackerRow[]; name: string }> {
    const page = await this.page('goal');
    const goal = page.goal;
    return {
      rows: page.tracker,
      name: goal
        ? `growth-${goal.startDate}-${goal.endDate}.csv`
        : 'growth.csv',
    };
  }

  /** Whether a goal has weeks at all; for the tool's "no goal yet" answer. */
  async hasGoal(): Promise<boolean> {
    const goal = await this.gateway.getGoal();
    return goal !== null && weeksOf(goal).length > 0;
  }

  private checkActivity(input: IGrowthActivityInput): IGrowthActivityInput {
    if (!isDate(input.date))
      throw new BadRequestException('The date is not a calendar date.');
    if (!GROWTH_CHANNELS.includes(input.channel)) {
      throw new BadRequestException(
        `The channel is one of: ${GROWTH_CHANNELS.join(', ')}.`,
      );
    }
    const link = input.link?.trim() || null;
    if (link !== null) {
      let ok = false;
      try {
        ok = ['http:', 'https:'].includes(new URL(link).protocol);
      } catch {
        ok = false;
      }
      if (!ok || link.length > LINK_MAX) {
        throw new BadRequestException('The link is an http or https address.');
      }
    }
    const note = (input.note ?? '').trim();
    if (note.length > ACTIVITY_NOTE_MAX) {
      throw new BadRequestException(
        `A note is at most ${ACTIVITY_NOTE_MAX} characters.`,
      );
    }
    return { date: input.date, channel: input.channel, link, note };
  }
}
