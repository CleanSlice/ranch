import { describe, expect, test } from 'bun:test';
import { localeOfPath, stripLocalePrefix } from './locale';

describe('localeOfPath', () => {
  test('a prefixed address is in that language', () => {
    expect(localeOfPath('/ru/agents')).toBe('ru');
    expect(localeOfPath('/ru')).toBe('ru');
    expect(localeOfPath('/ru/')).toBe('ru');
  });

  test('an unprefixed address is in the source language', () => {
    expect(localeOfPath('/agents')).toBe('en');
    expect(localeOfPath('/')).toBe('en');
    expect(localeOfPath('/en/agents')).toBe('en');
  });

  test('a lookalike first segment is not a language', () => {
    expect(localeOfPath('/rules')).toBe('en');
    expect(localeOfPath('/russian/agents')).toBe('en');
    expect(localeOfPath('/ru-agents')).toBe('en');
  });

  test('the prefix is case-sensitive', () => {
    expect(localeOfPath('/RU/agents')).toBe('en');
  });

  test('only the first segment decides', () => {
    expect(localeOfPath('/agents/ru')).toBe('en');
    expect(localeOfPath('/ru/agents/ru')).toBe('ru');
  });
});

describe('stripLocalePrefix', () => {
  test('the prefix comes off, the rest stays', () => {
    expect(stripLocalePrefix('/ru/agents')).toBe('/agents');
    expect(stripLocalePrefix('/ru/chats/42')).toBe('/chats/42');
  });

  test('the root of a language is the root', () => {
    expect(stripLocalePrefix('/ru')).toBe('/');
    expect(stripLocalePrefix('/ru/')).toBe('/');
  });

  test('an address without a prefix is unchanged', () => {
    expect(stripLocalePrefix('/agents')).toBe('/agents');
    expect(stripLocalePrefix('/')).toBe('/');
    expect(stripLocalePrefix('/en/agents')).toBe('/en/agents');
  });

  test('a lookalike first segment is left alone', () => {
    expect(stripLocalePrefix('/rules')).toBe('/rules');
    expect(stripLocalePrefix('/russian/agents')).toBe('/russian/agents');
  });
});
