import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '#/setup/prisma/prisma.service';
import { IGrowthGateway } from '../domain/growth.gateway';
import type {
  GithubClicks,
  GrowthChannel,
  GrowthRunTrigger,
  GrowthSource,
  IGrowthActivity,
  IGrowthActivityInput,
  IGrowthDay,
  IGrowthGoal,
  IGrowthReferrers,
  IGrowthRun,
  IGrowthWeekEntry,
  IReferrer,
  ISourceCount,
} from '../domain/growth.types';

const GOAL_ID = 'current';

type DayRow = Prisma.GrowthDayGetPayload<object>;
type RunRow = Prisma.GrowthCollectRunGetPayload<object>;
type ActivityRow = Prisma.GrowthActivityGetPayload<object>;

function json(value: unknown): Prisma.InputJsonValue | typeof Prisma.JsonNull {
  return value === null || value === undefined
    ? Prisma.JsonNull
    : (value as Prisma.InputJsonValue);
}

function dayToRow(d: IGrowthDay): Prisma.GrowthDayCreateInput {
  return {
    date: d.date,
    source: d.source,
    stars: d.stars ?? null,
    views: d.views ?? null,
    uniques: d.uniques ?? null,
    visitors: d.visitors ?? null,
    githubClicks: json(d.githubClicks),
    videoOpened: d.videoOpened ?? null,
    videoFinished: d.videoFinished ?? null,
    demoQuestions: d.demoQuestions ?? null,
    installCopied: d.installCopied ?? null,
    sources: json(d.sources),
    downloads: d.downloads ?? null,
    collectedAt: new Date(),
  };
}

function rowToDay(r: DayRow): IGrowthDay {
  return {
    date: r.date,
    source: r.source as GrowthSource,
    stars: r.stars,
    views: r.views,
    uniques: r.uniques,
    visitors: r.visitors,
    githubClicks: (r.githubClicks as GithubClicks | null) ?? null,
    videoOpened: r.videoOpened,
    videoFinished: r.videoFinished,
    demoQuestions: r.demoQuestions,
    installCopied: r.installCopied,
    sources: (r.sources as ISourceCount[] | null) ?? null,
    downloads: r.downloads,
  };
}

function rowToRun(r: RunRow): IGrowthRun {
  return {
    id: r.id,
    source: r.source as GrowthSource,
    trigger: r.trigger as GrowthRunTrigger,
    startedAt: r.startedAt,
    finishedAt: r.finishedAt,
    ok: r.ok,
    error: r.error,
    retryAt: r.retryAt,
  };
}

function rowToActivity(r: ActivityRow): IGrowthActivity {
  return {
    id: r.id,
    date: r.date,
    channel: r.channel as GrowthChannel,
    link: r.link,
    note: r.note,
  };
}

@Injectable()
export class GrowthGateway extends IGrowthGateway {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async getGoal(): Promise<IGrowthGoal | null> {
    const row = await this.prisma.growthGoal.findUnique({
      where: { id: GOAL_ID },
    });
    return row
      ? {
          startDate: row.startDate,
          endDate: row.endDate,
          target: row.target,
          timeZone: row.timeZone,
        }
      : null;
  }

  async putGoal(goal: IGrowthGoal, by: string | null): Promise<IGrowthGoal> {
    const data = { ...goal, updatedById: by };
    await this.prisma.growthGoal.upsert({
      where: { id: GOAL_ID },
      create: { id: GOAL_ID, ...data },
      update: data,
    });
    return goal;
  }

  async listWeeks(): Promise<IGrowthWeekEntry[]> {
    const rows = await this.prisma.growthWeek.findMany({
      orderBy: { monday: 'asc' },
    });
    return rows.map((r) => ({
      monday: r.monday,
      plan: r.plan,
      note: r.note,
      updatedAt: r.updatedAt,
    }));
  }

  async patchWeek(
    monday: string,
    patch: { plan?: number | null; note?: string | null },
    by: string | null,
  ): Promise<IGrowthWeekEntry> {
    const data = { ...patch, updatedById: by };
    const r = await this.prisma.growthWeek.upsert({
      where: { monday },
      create: { monday, ...data },
      update: data,
    });
    return {
      monday: r.monday,
      plan: r.plan,
      note: r.note,
      updatedAt: r.updatedAt,
    };
  }

  async listDays(
    sources: GrowthSource[],
    from: string,
    to: string,
  ): Promise<IGrowthDay[]> {
    const rows = await this.prisma.growthDay.findMany({
      where: { source: { in: sources }, date: { gte: from, lte: to } },
      orderBy: { date: 'asc' },
    });
    return rows.map(rowToDay);
  }

  async upsertDays(days: IGrowthDay[]): Promise<void> {
    if (days.length === 0) return;
    await this.prisma.$transaction(
      days.map((d) => {
        const row = dayToRow(d);
        return this.prisma.growthDay.upsert({
          where: { date_source: { date: d.date, source: d.source } },
          create: row,
          update: row,
        });
      }),
    );
  }

  async replaceSource(source: GrowthSource, days: IGrowthDay[]): Promise<void> {
    await this.prisma.$transaction([
      this.prisma.growthDay.deleteMany({ where: { source } }),
      this.prisma.growthDay.createMany({ data: days.map(dayToRow) }),
    ]);
  }

  async latestReferrers(): Promise<IGrowthReferrers | null> {
    const row = await this.prisma.growthReferrers.findFirst({
      orderBy: { date: 'desc' },
    });
    return row
      ? { date: row.date, rows: row.rows as unknown as IReferrer[] }
      : null;
  }

  async putReferrers(referrers: IGrowthReferrers): Promise<void> {
    const rows = referrers.rows as unknown as Prisma.InputJsonValue;
    await this.prisma.growthReferrers.upsert({
      where: { date: referrers.date },
      create: { date: referrers.date, rows },
      update: { rows, collectedAt: new Date() },
    });
  }

  async listActivities(): Promise<IGrowthActivity[]> {
    const rows = await this.prisma.growthActivity.findMany({
      orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
    });
    return rows.map(rowToActivity);
  }

  async getActivity(id: string): Promise<IGrowthActivity | null> {
    const row = await this.prisma.growthActivity.findUnique({ where: { id } });
    return row ? rowToActivity(row) : null;
  }

  async createActivity(
    input: IGrowthActivityInput,
    by: string | null,
  ): Promise<IGrowthActivity> {
    const row = await this.prisma.growthActivity.create({
      data: {
        date: input.date,
        channel: input.channel,
        link: input.link ?? null,
        note: input.note ?? '',
        createdById: by,
      },
    });
    return rowToActivity(row);
  }

  async updateActivity(
    id: string,
    patch: Partial<IGrowthActivityInput>,
  ): Promise<IGrowthActivity> {
    const row = await this.prisma.growthActivity.update({
      where: { id },
      data: patch,
    });
    return rowToActivity(row);
  }

  async removeActivity(id: string): Promise<void> {
    await this.prisma.growthActivity.deleteMany({ where: { id } });
  }

  async startRun(
    source: GrowthSource,
    trigger: GrowthRunTrigger,
  ): Promise<IGrowthRun> {
    return rowToRun(
      await this.prisma.growthCollectRun.create({ data: { source, trigger } }),
    );
  }

  async finishRun(
    id: string,
    result: { ok: boolean; error?: string | null; retryAt?: Date | null },
  ): Promise<void> {
    await this.prisma.growthCollectRun.update({
      where: { id },
      data: {
        finishedAt: new Date(),
        ok: result.ok,
        error: result.error ?? null,
        retryAt: result.retryAt ?? null,
      },
    });
  }

  async openRuns(): Promise<IGrowthRun[]> {
    const rows = await this.prisma.growthCollectRun.findMany({
      where: { finishedAt: null },
    });
    return rows.map(rowToRun);
  }

  async latestRuns(): Promise<{ latest: IGrowthRun[]; lastOk: IGrowthRun[] }> {
    // Four sources, a run a night each: `distinct` over the index keeps it small.
    const [latest, lastOk] = await Promise.all([
      this.prisma.growthCollectRun.findMany({
        orderBy: [{ source: 'asc' }, { startedAt: 'desc' }],
        distinct: ['source'],
      }),
      this.prisma.growthCollectRun.findMany({
        where: { ok: true },
        orderBy: [{ source: 'asc' }, { startedAt: 'desc' }],
        distinct: ['source'],
      }),
    ]);
    return { latest: latest.map(rowToRun), lastOk: lastOk.map(rowToRun) };
  }

  async lastScheduledRun(): Promise<IGrowthRun | null> {
    const row = await this.prisma.growthCollectRun.findFirst({
      where: { trigger: 'schedule' },
      orderBy: { startedAt: 'desc' },
    });
    return row ? rowToRun(row) : null;
  }

  async pruneRuns(before: Date): Promise<void> {
    await this.prisma.growthCollectRun.deleteMany({
      where: { startedAt: { lt: before } },
    });
  }
}
