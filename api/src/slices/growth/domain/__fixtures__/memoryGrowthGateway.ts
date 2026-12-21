import { IGrowthGateway } from '../growth.gateway';
import type {
  GrowthRunTrigger,
  GrowthSource,
  IGrowthActivity,
  IGrowthActivityInput,
  IGrowthDay,
  IGrowthGoal,
  IGrowthReferrers,
  IGrowthRun,
  IGrowthWeekEntry,
} from '../growth.types';

/** The growth tables in memory, for specs. */
export class MemoryGrowthGateway extends IGrowthGateway {
  goal: IGrowthGoal | null = null;
  weeks = new Map<string, IGrowthWeekEntry>();
  days = new Map<string, IGrowthDay>();
  referrers: IGrowthReferrers[] = [];
  activities: IGrowthActivity[] = [];
  runs: IGrowthRun[] = [];
  private seq = 0;
  /** The clock runs use; specs move it. */
  now = new Date('2026-12-24T10:00:00Z');

  async getGoal() {
    return this.goal;
  }
  async putGoal(goal: IGrowthGoal) {
    this.goal = goal;
    return goal;
  }
  async listWeeks() {
    return [...this.weeks.values()].sort((a, b) =>
      a.monday.localeCompare(b.monday),
    );
  }
  async patchWeek(
    monday: string,
    patch: { plan?: number | null; note?: string | null },
  ) {
    const old = this.weeks.get(monday) ?? {
      monday,
      plan: null,
      note: null,
      updatedAt: this.now,
    };
    const next = { ...old, ...patch, updatedAt: this.now };
    this.weeks.set(monday, next);
    return next;
  }
  async listDays(sources: GrowthSource[], from: string, to: string) {
    return [...this.days.values()]
      .filter(
        (d) => sources.includes(d.source) && d.date >= from && d.date <= to,
      )
      .sort((a, b) => a.date.localeCompare(b.date));
  }
  async upsertDays(days: IGrowthDay[]) {
    for (const d of days) this.days.set(`${d.date}|${d.source}`, d);
  }
  async replaceSource(source: GrowthSource, days: IGrowthDay[]) {
    for (const [key, d] of this.days)
      if (d.source === source) this.days.delete(key);
    await this.upsertDays(days);
  }
  async latestReferrers() {
    return (
      [...this.referrers].sort((a, b) => b.date.localeCompare(a.date))[0] ??
      null
    );
  }
  async putReferrers(r: IGrowthReferrers) {
    this.referrers = [...this.referrers.filter((x) => x.date !== r.date), r];
  }
  async listActivities() {
    return [...this.activities].sort((a, b) => a.date.localeCompare(b.date));
  }
  async getActivity(id: string) {
    return this.activities.find((a) => a.id === id) ?? null;
  }
  async createActivity(input: IGrowthActivityInput) {
    const a: IGrowthActivity = {
      id: `act-${++this.seq}`,
      date: input.date,
      channel: input.channel,
      link: input.link ?? null,
      note: input.note ?? '',
    };
    this.activities.push(a);
    return a;
  }
  async updateActivity(id: string, patch: Partial<IGrowthActivityInput>) {
    const i = this.activities.findIndex((a) => a.id === id);
    this.activities[i] = { ...this.activities[i], ...patch } as IGrowthActivity;
    return this.activities[i];
  }
  async removeActivity(id: string) {
    this.activities = this.activities.filter((a) => a.id !== id);
  }
  async startRun(source: GrowthSource, trigger: GrowthRunTrigger) {
    const run: IGrowthRun = {
      id: `run-${++this.seq}`,
      source,
      trigger,
      startedAt: this.now,
      finishedAt: null,
      ok: null,
      error: null,
      retryAt: null,
    };
    this.runs.push(run);
    return run;
  }
  async finishRun(
    id: string,
    result: { ok: boolean; error?: string | null; retryAt?: Date | null },
  ) {
    const run = this.runs.find((r) => r.id === id);
    if (run) {
      Object.assign(run, {
        finishedAt: this.now,
        ok: result.ok,
        error: result.error ?? null,
        retryAt: result.retryAt ?? null,
      });
    }
  }
  async openRuns() {
    return this.runs.filter((r) => r.finishedAt === null);
  }
  async latestRuns() {
    const newest = (rows: IGrowthRun[]) => {
      const by = new Map<string, IGrowthRun>();
      for (const r of rows) {
        const seen = by.get(r.source);
        if (!seen || seen.startedAt <= r.startedAt) by.set(r.source, r);
      }
      return [...by.values()];
    };
    return {
      latest: newest(this.runs),
      lastOk: newest(this.runs.filter((r) => r.ok === true)),
    };
  }
  async lastScheduledRun() {
    const scheduled = this.runs.filter((r) => r.trigger === 'schedule');
    return scheduled.sort((a, b) => +b.startedAt - +a.startedAt)[0] ?? null;
  }
  async pruneRuns(before: Date) {
    this.runs = this.runs.filter((r) => r.startedAt >= before);
  }
}
