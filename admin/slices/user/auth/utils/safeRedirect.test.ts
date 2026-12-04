import { describe, expect, test } from 'bun:test';
import { safeRedirect } from './safeRedirect';

describe('safeRedirect', () => {
  test('a page of this console passes as it is', () => {
    expect(safeRedirect('/templates')).toBe('/templates');
    expect(safeRedirect('/agents/abc?tab=files')).toBe('/agents/abc?tab=files');
    expect(safeRedirect('/settings/storage#keys')).toBe('/settings/storage#keys');
  });

  test('another host is refused, however it is written', () => {
    expect(safeRedirect('//evil.example')).toBe(null);
    expect(safeRedirect('/\\evil.example')).toBe(null);
    expect(safeRedirect('/a\\b')).toBe(null);
    expect(safeRedirect('https://evil.example')).toBe(null);
    expect(safeRedirect('javascript:alert(1)')).toBe(null);
    expect(safeRedirect('/\t/evil.example')).toBe(null);
    expect(safeRedirect(' /templates')).toBe(null);
  });

  test('what is not a path is nothing', () => {
    expect(safeRedirect('')).toBe(null);
    expect(safeRedirect('/')).toBe(null);
    expect(safeRedirect('templates')).toBe(null);
    expect(safeRedirect(undefined)).toBe(null);
    expect(safeRedirect(null)).toBe(null);
    expect(safeRedirect(['/templates'])).toBe(null);
  });

  test('the pages around signing in are not a destination', () => {
    expect(safeRedirect('/login')).toBe(null);
    expect(safeRedirect('/login?redirect=/login')).toBe(null);
    expect(safeRedirect('/setup')).toBe(null);
    expect(safeRedirect('/access-denied')).toBe(null);
  });
});
