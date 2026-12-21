import { csvCell, growthCsv } from './growthCsv';
import type { IGrowthTrackerRow } from './growthPage';

const ROW: IGrowthTrackerRow = {
  week: 'W4',
  monday: '2026-12-21',
  sunday: '2026-12-27',
  plan: 150,
  actual: 190,
  gained: 140,
  status: 'in_progress',
  ghUniques: 1170,
  conversion: 140 / 1170,
  siteVisitors: 3410,
  clicks: 412,
  topSource: 'example.com',
  npm: 260,
  note: 'Posts, "6 channels", and more',
};

describe('growthCsv', () => {
  it('writes a header and one row per week', () => {
    const lines = growthCsv([ROW]).trimEnd().split('\r\n');
    expect(lines).toHaveLength(2);
    expect(lines[0]).toMatch(/^Week,Dates,Plan \(cum\.\)/);
    expect(lines[1]).toBe(
      'W4,2026-12-21 – 2026-12-27,150,190,140,In progress,1170,12.0%,3410,412,example.com,260,"Posts, ""6 channels"", and more"',
    );
  });

  it('leaves empty what was not collected', () => {
    const line = growthCsv([
      { ...ROW, actual: null, status: null, conversion: null, note: null },
    ])
      .trimEnd()
      .split('\r\n')[1];
    expect(line.startsWith('W4,2026-12-21 – 2026-12-27,150,,140,,1170,,')).toBe(
      true,
    );
    expect(line.endsWith(',')).toBe(true);
  });

  it('keeps a spreadsheet from running a note as a formula', () => {
    expect(csvCell('=1+1')).toBe("'=1+1");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell(-3)).toBe('-3');
    expect(csvCell(' =1+1')).toBe("' =1+1");
    expect(csvCell('\t=1')).toBe("'\t=1");
    expect(csvCell('\r=1')).toBe('"\'\r=1"');
  });
});
