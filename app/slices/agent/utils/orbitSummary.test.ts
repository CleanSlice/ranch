import { describe, expect, test } from 'bun:test';
import { orbitLegend, orbitSummary } from './orbitSummary';

describe('the line under the small orbit', () => {
  test('no agents', () => {
    expect(orbitSummary([])).toEqual({ running: 0, total: 0, failed: 0 });
  });

  test('all running', () => {
    expect(orbitSummary([{ status: 'running' }, { status: 'running' }])).toEqual({
      running: 2,
      total: 2,
      failed: 0,
    });
  });

  test('failed and unreachable both need a person; starting and stopped do not', () => {
    const agents = ['running', 'failed', 'unreachable', 'deploying', 'stopped'].map((status) => ({ status }));
    expect(orbitSummary(agents)).toEqual({ running: 1, total: 5, failed: 2 });
  });

  test('a status this console does not know counts in the total only', () => {
    expect(orbitSummary([{ status: 'hibernating' }])).toEqual({ running: 0, total: 1, failed: 0 });
  });
});

describe('the legend', () => {
  test('only statuses that have agents, in legend order', () => {
    const agents = ['stopped', 'running', 'running', 'failed'].map((status) => ({ status }));
    expect(orbitLegend(agents).map((e) => [e.status, e.count])).toEqual([
      ['running', 2],
      ['failed', 1],
      ['stopped', 1],
    ]);
  });
});
