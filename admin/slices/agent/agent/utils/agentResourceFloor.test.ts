import { describe, expect, test } from 'bun:test';
import { cpuProblem, memoryProblem, parseCpuMilli, parseMemoryBytes } from './agentResourceFloor';

// RANCH-67: what the API refuses, said under the field before the save.
describe('agent resource floor', () => {
  test('reads the quantities an operator types', () => {
    expect(parseCpuMilli(' 250m ')).toBe(250);
    expect(parseCpuMilli('1.5')).toBe(1500);
    expect(parseCpuMilli('a lot')).toBe(null);
    expect(parseMemoryBytes('1Gi')).toBe(1024 ** 3);
    expect(parseMemoryBytes('600M')).toBe(600e6);
    expect(parseMemoryBytes('2GB')).toBe(null);
  });

  test('takes the floor and anything above it', () => {
    expect(cpuProblem('100m')).toBe(null);
    expect(cpuProblem('0.1')).toBe(null);
    expect(cpuProblem('2')).toBe(null);
    expect(memoryProblem('512Mi')).toBe(null);
    expect(memoryProblem('2Gi')).toBe(null);
  });

  test('leaves empty to the form', () => {
    expect(cpuProblem('')).toBe(null);
    expect(memoryProblem('  ')).toBe(null);
  });

  test('refuses below the floor, and says why', () => {
    expect(cpuProblem('50m')).toBe('At least 100m: every agent pod requests that much.');
    expect(memoryProblem('256Mi')).toContain('At least 512Mi');
    expect(memoryProblem('256Mi')).toContain('about 2Gi');
    // Decimal megabytes: 500M is less than 512Mi.
    expect(memoryProblem('500M')).toContain('At least 512Mi');
  });

  test('refuses what is not an amount', () => {
    expect(cpuProblem('fast')).toBe('Not a CPU amount. Use one such as 500m or 1.');
    expect(memoryProblem('2GB')).toBe('Not a memory amount. Use one such as 512Mi or 2Gi.');
  });
});
