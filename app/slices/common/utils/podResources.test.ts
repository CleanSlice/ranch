import { describe, expect, test } from 'bun:test';
import { cpuCores, memoryGb } from './podResources';

describe('cpuCores', () => {
  test('millicores and whole cores', () => {
    expect(cpuCores('1000m')).toBe(1);
    expect(cpuCores('500m')).toBe(0.5);
    expect(cpuCores('2')).toBe(2);
    expect(cpuCores('250m')).toBe(0.3);
  });
  test('null for what it does not know', () => {
    expect(cpuCores('')).toBe(null);
    expect(cpuCores('1 core')).toBe(null);
    expect(cpuCores(undefined)).toBe(null);
    expect(cpuCores('0m')).toBe(null);
  });
});

describe('memoryGb', () => {
  test('binary and decimal units', () => {
    expect(memoryGb('1Gi')).toBe(1);
    expect(memoryGb('2Gi')).toBe(2);
    expect(memoryGb('512Mi')).toBe(0.5);
    expect(memoryGb('1500M')).toBe(1.5);
  });
  test('null for what it does not know', () => {
    expect(memoryGb('1GB')).toBe(null);
    expect(memoryGb('')).toBe(null);
    expect(memoryGb('lots')).toBe(null);
  });
});
