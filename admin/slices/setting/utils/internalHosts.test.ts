import { describe, expect, test } from 'bun:test';
import { internalHostsOf, internalHostsText } from './internalHosts';

// The Internal hosts page shows the list one host a line and sends the API
// an array. What is a host and what is not is the API's to say
// (`internalHostsSetting.ts`): this only turns lines into a list and back.

describe('internalHostsOf', () => {
  test('one host a line', () => {
    expect(internalHostsOf('wiki.example.com\n10.0.0.7:9000\n')).toEqual([
      'wiki.example.com',
      '10.0.0.7:9000',
    ]);
  });

  test('takes commas and spaces between hosts too, and Windows line ends', () => {
    expect(internalHostsOf(' wiki.example.com, tools.example.com\r\n  gitea.internal ')).toEqual([
      'wiki.example.com',
      'tools.example.com',
      'gitea.internal',
    ]);
  });

  test('keeps each host once, in the order typed', () => {
    expect(internalHostsOf('b.example.com\na.example.com\nB.example.com\n')).toEqual([
      'b.example.com',
      'a.example.com',
    ]);
  });

  test('sends what was typed, for the API to refuse in its own words', () => {
    expect(internalHostsOf('https://wiki.example.com/x\n*.example.com')).toEqual([
      'https://wiki.example.com/x',
      '*.example.com',
    ]);
  });

  test('an empty field is an empty list', () => {
    expect(internalHostsOf('')).toEqual([]);
    expect(internalHostsOf(' \n\n ')).toEqual([]);
  });
});

describe('internalHostsText', () => {
  test('a stored list, one host a line', () => {
    expect(internalHostsText(['wiki.example.com', '10.0.0.7:9000'])).toBe(
      'wiki.example.com\n10.0.0.7:9000',
    );
  });

  test('a list that arrived as its JSON text', () => {
    expect(internalHostsText('["wiki.example.com"]')).toBe('wiki.example.com');
  });

  test('nothing stored, or something that is not a list', () => {
    expect(internalHostsText(undefined)).toBe('');
    expect(internalHostsText(null)).toBe('');
    expect(internalHostsText('wiki.example.com')).toBe('');
    expect(internalHostsText({ a: 1 })).toBe('');
    expect(internalHostsText(['wiki.example.com', 7, null])).toBe('wiki.example.com');
  });

  test('what the field shows is what a save sends back', () => {
    const stored = ['wiki.example.com', '10.0.0.7:9000'];
    expect(internalHostsOf(internalHostsText(stored))).toEqual(stored);
  });
});
