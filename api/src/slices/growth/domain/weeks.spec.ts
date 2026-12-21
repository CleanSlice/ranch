import {
  addDays,
  carriedPlans,
  conversion,
  dayOfWeek,
  daysLeft,
  isDate,
  isMonday,
  isTimeZone,
  mondayOf,
  neededPerWeek,
  planToDate,
  statusOf,
  todayIn,
  weekIndexOf,
  weeksOf,
} from './weeks';

// The design's goal: 1 000 new stars from 1 Dec to 28 Feb, today 24 Dec.
const GOAL = { startDate: '2026-12-01', endDate: '2027-02-28' };
const PLANS = new Map<string, number | null>([
  ['2026-11-30', 0],
  ['2026-12-07', 10],
  ['2026-12-14', 30],
  ['2026-12-21', 150],
  ['2026-12-28', 160],
]);

describe('weeks of a goal', () => {
  it('runs Monday to Sunday from the week of the start to the week of the end', () => {
    const weeks = weeksOf(GOAL);
    expect(weeks).toHaveLength(13);
    expect(weeks[0]).toEqual({
      label: 'W1',
      monday: '2026-11-30',
      sunday: '2026-12-06',
    });
    expect(weeks[12]).toEqual({
      label: 'W13',
      monday: '2027-02-22',
      sunday: '2027-02-28',
    });
  });

  it('starts mid-week in the week that holds the start', () => {
    expect(weeksOf({ startDate: '2026-12-03', endDate: '2026-12-03' })).toEqual(
      [{ label: 'W1', monday: '2026-11-30', sunday: '2026-12-06' }],
    );
  });

  it('finds the week of a date, and none outside the goal', () => {
    const weeks = weeksOf(GOAL);
    expect(weekIndexOf(weeks, '2026-12-24')).toBe(3);
    expect(weekIndexOf(weeks, '2027-03-01')).toBe(-1);
  });
});

describe('dates', () => {
  it('reads Mondays, weekdays and day steps', () => {
    expect(mondayOf('2026-12-24')).toBe('2026-12-21');
    expect(mondayOf('2026-12-27')).toBe('2026-12-21');
    expect(dayOfWeek('2026-12-24')).toBe(4);
    expect(isMonday('2026-12-21')).toBe(true);
    expect(isMonday('2026-12-22')).toBe(false);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('refuses what is not a calendar date or a zone', () => {
    expect(isDate('2026-02-30')).toBe(false);
    expect(isDate('2026-12-24')).toBe(true);
    expect(isTimeZone('Europe/Kyiv')).toBe(true);
    expect(isTimeZone('Mars/Base')).toBe(false);
  });

  it('cuts today in the goal zone, not in UTC', () => {
    // Monday 01:00 in Kyiv is still Sunday in UTC.
    const now = new Date('2026-12-20T23:00:00Z');
    expect(todayIn('Europe/Kyiv', now)).toBe('2026-12-21');
    expect(todayIn('UTC', now)).toBe('2026-12-20');
  });
});

describe('plan and pace', () => {
  const weeks = weeksOf(GOAL);
  const carried = carriedPlans(weeks, PLANS);

  it('carries the last plan into weeks without one', () => {
    expect(carried.slice(0, 7)).toEqual([0, 10, 30, 150, 160, 160, 160]);
  });

  it('takes the plan to date from the week of today, as the design does', () => {
    expect(planToDate(weeks, carried, '2026-12-24')).toBe(150);
    expect(planToDate(weeks, carried, '2026-11-01')).toBe(0);
    expect(planToDate(weeks, carried, '2027-04-01')).toBe(160);
  });

  it('gives a past week its status against plan and the current one in progress', () => {
    expect(statusOf(weeks[2], 50, 30, '2026-12-24')).toBe('on_track');
    expect(statusOf(weeks[2], 20, 30, '2026-12-24')).toBe('behind');
    expect(statusOf(weeks[3], 190, 150, '2026-12-24')).toBe('in_progress');
    expect(statusOf(weeks[4], 0, 160, '2026-12-24')).toBeNull();
  });

  it('counts the days left without the end day, and the pace needed', () => {
    expect(daysLeft('2026-12-24', '2027-02-28')).toBe(66);
    // (1 000 − 190) / (66 / 7) = 85.9 → 86, the design's "about 86 a week".
    expect(neededPerWeek(1000, 190, '2026-12-24', '2027-02-28')).toBe(86);
    expect(neededPerWeek(1000, 1000, '2026-12-24', '2027-02-28')).toBeNull();
    expect(neededPerWeek(1000, 190, '2027-03-01', '2027-02-28')).toBeNull();
  });

  it('divides stars by visitors only when there were visitors', () => {
    expect(conversion(140, 1170)).toBeCloseTo(0.1197, 4);
    expect(conversion(3, 0)).toBeNull();
    expect(conversion(null, 10)).toBeNull();
  });
});
