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
} from './growth.types';

/** The growth slice's tables (data-model.md). Nothing outside the slice reads them. */
export abstract class IGrowthGateway {
  abstract getGoal(): Promise<IGrowthGoal | null>;
  abstract putGoal(goal: IGrowthGoal, by: string | null): Promise<IGrowthGoal>;

  abstract listWeeks(): Promise<IGrowthWeekEntry[]>;
  /** Only the fields given change; `null` clears one. */
  abstract patchWeek(
    monday: string,
    patch: { plan?: number | null; note?: string | null },
    by: string | null,
  ): Promise<IGrowthWeekEntry>;

  /** Days of the sources from `from` to `to`, both included, oldest first. */
  abstract listDays(
    sources: GrowthSource[],
    from: string,
    to: string,
  ): Promise<IGrowthDay[]>;
  /** Writes each day, replacing the row of the same date and source. */
  abstract upsertDays(days: IGrowthDay[]): Promise<void>;
  /** Replaces every row of `source` with `days`, in one transaction. */
  abstract replaceSource(
    source: GrowthSource,
    days: IGrowthDay[],
  ): Promise<void>;

  abstract latestReferrers(): Promise<IGrowthReferrers | null>;
  abstract putReferrers(referrers: IGrowthReferrers): Promise<void>;

  abstract listActivities(): Promise<IGrowthActivity[]>;
  abstract getActivity(id: string): Promise<IGrowthActivity | null>;
  abstract createActivity(
    input: IGrowthActivityInput,
    by: string | null,
  ): Promise<IGrowthActivity>;
  abstract updateActivity(
    id: string,
    patch: Partial<IGrowthActivityInput>,
  ): Promise<IGrowthActivity>;
  abstract removeActivity(id: string): Promise<void>;

  abstract startRun(
    source: GrowthSource,
    trigger: GrowthRunTrigger,
  ): Promise<IGrowthRun>;
  abstract finishRun(
    id: string,
    result: { ok: boolean; error?: string | null; retryAt?: Date | null },
  ): Promise<void>;
  /** Runs with no end, of any source. */
  abstract openRuns(): Promise<IGrowthRun[]>;
  /** The newest run of each source, and the newest successful one. */
  abstract latestRuns(): Promise<{
    latest: IGrowthRun[];
    lastOk: IGrowthRun[];
  }>;
  /** The newest run started by the schedule, of any source. */
  abstract lastScheduledRun(): Promise<IGrowthRun | null>;
  abstract pruneRuns(before: Date): Promise<void>;
}
