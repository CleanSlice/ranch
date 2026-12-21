import type { IGrowthTrackerRow } from './growthPage';

/**
 * The weekly tracker as a CSV file (FR-024, contracts/api.md). The same rows
 * the page shows, so the file and the table cannot disagree.
 */

const HEADER = [
  'Week',
  'Dates',
  'Plan (cum.)',
  'Actual (cum.)',
  'Gained',
  'Status',
  'GitHub visitors',
  'Conversion',
  'Site visitors',
  'Clicks to GitHub',
  'Top source',
  'npm',
  'Notes',
];

const STATUS: Record<NonNullable<IGrowthTrackerRow['status']>, string> = {
  on_track: 'On track',
  behind: 'Behind',
  in_progress: 'In progress',
};

/**
 * One cell, quoted per RFC 4180. Text a spreadsheet would run as a formula
 * (=, +, - or @ first, after any blank, or a leading tab or carriage return)
 * gets a leading apostrophe: a note is typed by a person and opened by another.
 */
export function csvCell(value: string | number | null): string {
  if (value === null) return '';
  let text = String(value);
  if (typeof value === 'string' && /^(\s*[=+\-@]|[\t\r])/.test(text))
    text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function growthCsv(rows: IGrowthTrackerRow[]): string {
  const lines = [
    HEADER,
    ...rows.map((r) => [
      r.week,
      `${r.monday} – ${r.sunday}`,
      r.plan,
      r.actual,
      r.gained,
      r.status ? STATUS[r.status] : null,
      r.ghUniques,
      r.conversion === null ? null : `${(r.conversion * 100).toFixed(1)}%`,
      r.siteVisitors,
      r.clicks,
      r.topSource,
      r.npm,
      r.note,
    ]),
  ];
  return (
    lines.map((cells) => cells.map(csvCell).join(',')).join('\r\n') + '\r\n'
  );
}
