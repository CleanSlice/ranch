import { formatNumber } from '#common/utils/format';

/** A share of the bar, 0–100, for a value out of a total. */
export function barPercent(value: number | null | undefined, total: number | null | undefined): number {
  if (!value || !total || total <= 0) return 0;
  return Math.max(0, Math.min(100, (value / total) * 100));
}

/** `+140`, `−12`, `0`: a change always carries its sign. */
export function signed(value: number): string {
  if (value > 0) return `+${formatNumber(value)}`;
  if (value < 0) return `−${formatNumber(-value)}`;
  return '0';
}

export type Tone = 'good' | 'bad' | 'neutral';

export const toneOf = (value: number | null | undefined): Tone =>
  !value ? 'neutral' : value > 0 ? 'good' : 'bad';

/** The pill beside the headline: how far the new stars are from the plan to date. */
export function gapLabel(gap: number): string {
  if (gap > 0) return `${signed(gap)} ahead of plan`;
  if (gap < 0) return `${formatNumber(-gap)} behind plan`;
  return 'On plan';
}

/** This week against its own plan: `+20 over`, `12 under`. */
export function weekDiffLabel(diff: number): string {
  if (diff > 0) return `${signed(diff)} over`;
  if (diff < 0) return `${formatNumber(-diff)} under`;
  return 'on plan';
}

/** Tailwind classes for a tone, the same in every pill and figure. */
export const TONE_CLASS: Record<Tone, string> = {
  good: 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300',
  bad: 'bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300',
  neutral: 'bg-muted text-muted-foreground',
};
