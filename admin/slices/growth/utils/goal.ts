/** The goal form's rules (RANCH-89); the API checks the same and answers 400. */

export interface IGoalForm {
  startDate: string;
  endDate: string;
  target: number | null;
  timeZone: string;
}

/** What is wrong with the form, in plain words; empty when it can be saved. */
export function goalProblems(form: IGoalForm, zones: string[]): string[] {
  const problems: string[] = [];
  const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);
  if (!isDate(form.startDate) || !isDate(form.endDate)) problems.push('Pick a start and an end date.');
  else if (form.endDate <= form.startDate) problems.push('The end date must be after the start date.');
  if (!Number.isInteger(form.target) || (form.target ?? 0) < 1) problems.push('The target is a whole number of 1 or more.');
  if (!zones.includes(form.timeZone)) problems.push('Pick a time zone from the list.');
  return problems;
}

/** Every IANA zone the browser knows, with UTC first; the API checks the name again. */
export function timeZoneOptions(): string[] {
  const all = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : [];
  return ['UTC', ...all.filter((zone) => zone !== 'UTC')];
}

/** The browser's own zone, the form's default. */
export function browserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
}
