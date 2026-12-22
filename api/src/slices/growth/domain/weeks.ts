import type { IGrowthGoal } from './growth.types';

/**
 * Calendar arithmetic of a growth goal (RANCH-89, spec 051). Pure: dates in,
 * numbers out, no clock and no store.
 *
 * Dates are `YYYY-MM-DD` and are handled as UTC midnights only to count days
 * between them; no instant ever leaves this file.
 */

const DAY_MS = 86_400_000;

function toUtc(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  return Date.UTC(y, m - 1, d);
}

function fromUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function isDate(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    fromUtc(toUtc(value)) === value
  );
}

export function addDays(date: string, days: number): string {
  return fromUtc(toUtc(date) + days * DAY_MS);
}

/** Days from `a` to `b`: 0 for the same day, negative when `b` is earlier. */
export function daysBetween(a: string, b: string): number {
  return Math.round((toUtc(b) - toUtc(a)) / DAY_MS);
}

/** The Monday of the week `date` is in. Weeks run Monday to Sunday (FR-003). */
export function mondayOf(date: string): string {
  const weekday = new Date(toUtc(date)).getUTCDay(); // 0 Sunday … 6 Saturday
  return addDays(date, -((weekday + 6) % 7));
}

export function isMonday(date: string): boolean {
  return isDate(date) && mondayOf(date) === date;
}

/** 1 on Monday … 7 on Sunday. */
export function dayOfWeek(date: string): number {
  return daysBetween(mondayOf(date), date) + 1;
}

export function isTimeZone(zone: unknown): zone is string {
  if (typeof zone !== 'string' || zone.length === 0) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** The calendar date at `now` in `zone`. */
export function todayIn(zone: string, now: Date): string {
  // en-CA writes dates as YYYY-MM-DD; the parts are read by type anyway.
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

/** The wall-clock `HH:MM` at `now` in `zone`. */
export function clockIn(zone: string, now: Date): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)?.value;
  return `${part('hour')}:${part('minute')}`;
}

export interface IGoalWeek {
  /** W1, W2, … */
  label: string;
  monday: string;
  sunday: string;
}

/** The weeks of a goal: from the week holding its start to the week holding its end. */
export function weeksOf(
  goal: Pick<IGrowthGoal, 'startDate' | 'endDate'>,
): IGoalWeek[] {
  const weeks: IGoalWeek[] = [];
  const last = mondayOf(goal.endDate);
  for (let monday = mondayOf(goal.startDate), i = 1; monday <= last; i++) {
    weeks.push({ label: `W${i}`, monday, sunday: addDays(monday, 6) });
    monday = addDays(monday, 7);
  }
  return weeks;
}

/** Index of the week holding `date`, or -1 when it is outside the goal. */
export function weekIndexOf(weeks: IGoalWeek[], date: string): number {
  return weeks.findIndex((w) => w.monday <= date && date <= w.sunday);
}

/**
 * The cumulative plan of every week, a week without a plan carrying the last
 * planned figure before it (0 before any). The carried figure is what
 * "ahead" and "behind" are measured against; the tracker still shows the
 * week's own cell as empty.
 */
export function carriedPlans(
  weeks: IGoalWeek[],
  plans: ReadonlyMap<string, number | null>,
): number[] {
  let carried = 0;
  return weeks.map((w) => {
    const own = plans.get(w.monday);
    if (own !== null && own !== undefined) carried = own;
    return carried;
  });
}

/**
 * The plan to date (FR-005): the cumulative plan of the week holding
 * `today` — what that week is meant to end on, as the design reads "Plan to
 * date 150" on day 4 of a week planned at 150. Before the goal: 0. After it:
 * the last week's.
 */
export function planToDate(
  weeks: IGoalWeek[],
  carried: number[],
  today: string,
): number {
  if (weeks.length === 0 || today < weeks[0].monday) return 0;
  const i = weekIndexOf(weeks, today);
  return i === -1 ? carried[carried.length - 1] : carried[i];
}

export type WeekStatus = 'on_track' | 'behind' | 'in_progress';

/** A past week against its plan, the current week as in progress, a future week as nothing. */
export function statusOf(
  week: IGoalWeek,
  actual: number,
  plan: number,
  today: string,
): WeekStatus | null {
  if (today < week.monday) return null;
  if (today <= week.sunday) return 'in_progress';
  return actual >= plan ? 'on_track' : 'behind';
}

/** Stars per visitor, as a fraction; null when there were no visitors to divide by. */
export function conversion(
  stars: number | null,
  uniques: number | null,
): number | null {
  if (stars === null || uniques === null || uniques <= 0) return null;
  return stars / uniques;
}

/** Days from `today` to the goal's end, never below zero. The end day is not counted. */
export function daysLeft(today: string, endDate: string): number {
  return Math.max(0, daysBetween(today, endDate));
}

/**
 * Stars a week needed from today to reach the target by the end, rounded up
 * so the figure is never short of what the goal asks. Null once the goal has
 * ended or the target is reached: there is nothing left to pace.
 */
export function neededPerWeek(
  target: number,
  newStars: number,
  today: string,
  endDate: string,
): number | null {
  const left = daysLeft(today, endDate);
  const remaining = target - newStars;
  if (left <= 0 || remaining <= 0) return null;
  return Math.ceil(remaining / (left / 7));
}
