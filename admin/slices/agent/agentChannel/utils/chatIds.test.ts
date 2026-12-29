import { describe, expect, test } from 'bun:test';
import { CHAT_ID_DELIMITER, chatIdsFrom, chatIdsOnSubmit } from './chatIds';

describe('admin chat ids as chips (RANCH-126)', () => {
  // Enter is not proved here: the field adds what was typed on that key
  // itself, without asking the delimiter. That is the browser check's.
  test('a comma, a space and a line break of a pasted list each end an id, which becomes a chip', () => {
    for (const end of [',', ' ', '\n']) {
      expect(chatIdsFrom(`123456789${end}`)).toEqual({ ids: ['123456789'], refused: [] });
      // The field asks this of every keystroke and of a pasted text.
      expect(CHAT_ID_DELIMITER.test(end)).toBe(true);
    }
    expect(CHAT_ID_DELIMITER.test('7')).toBe(false);
  });

  test('the delimiter keeps no place between two keystrokes', () => {
    expect(CHAT_ID_DELIMITER.global).toBe(false);
    expect(CHAT_ID_DELIMITER.sticky).toBe(false);
  });

  test('a pasted list makes one chip per id', () => {
    expect(chatIdsFrom('111, 222 333')).toEqual({ ids: ['111', '222', '333'], refused: [] });
    expect(chatIdsFrom(' 111,\n222,, ')).toEqual({ ids: ['111', '222'], refused: [] });
  });

  test('a group’s id, which starts with a minus, is an id', () => {
    expect(chatIdsFrom('-1001234567890')).toEqual({ ids: ['-1001234567890'], refused: [] });
  });

  test('the same id twice is one chip', () => {
    expect(chatIdsFrom('111,222,111')).toEqual({ ids: ['111', '222'], refused: [] });
  });

  test('text that is not an id makes no chip and is quoted', () => {
    expect(chatIdsFrom('abc,')).toEqual({ ids: [], refused: ['abc'] });
    expect(chatIdsFrom('111,12a,222,1-2')).toEqual({ ids: ['111', '222'], refused: ['12a', '1-2'] });
  });

  test('nothing typed is nothing: no chip and nothing quoted', () => {
    expect(chatIdsFrom('')).toEqual({ ids: [], refused: [] });
    expect(chatIdsFrom(' , ')).toEqual({ ids: [], refused: [] });
  });
});

describe('what a save sends as admin chat ids (RANCH-126)', () => {
  test('an id still typed when Connect is pressed counts', () => {
    expect(chatIdsOnSubmit(['111'], '222', '111')).toEqual({ refused: [], adminIds: '111,222' });
    expect(chatIdsOnSubmit([], ' 333 ', '')).toEqual({ refused: [], adminIds: '333' });
  });

  test('typed text that is not an id stops the save and is quoted', () => {
    expect(chatIdsOnSubmit(['111'], 'abc', '111')).toEqual({ refused: ['abc'], adminIds: undefined });
  });

  test('untouched, the list is not sent: the stored one stays as it was', () => {
    expect(chatIdsOnSubmit(['111', '222'], '', '111,222')).toEqual({ refused: [], adminIds: undefined });
    // Saved before the chips, with a space after the comma.
    expect(chatIdsOnSubmit(['111', '222'], '', '111, 222')).toEqual({ refused: [], adminIds: undefined });
    expect(chatIdsOnSubmit([], '', '')).toEqual({ refused: [], adminIds: undefined });
  });

  test('stored text that is not an id is quoted, and an untouched save keeps it', () => {
    // Saved by the form that took any text.
    const stored = '111, @docs_admin';
    expect(chatIdsFrom(stored)).toEqual({ ids: ['111'], refused: ['@docs_admin'] });
    expect(chatIdsOnSubmit(['111'], '', stored)).toEqual({ refused: [], adminIds: undefined });
  });

  test('emptied, it is sent empty, which clears the stored ids', () => {
    expect(chatIdsOnSubmit([], '', '111,222')).toEqual({ refused: [], adminIds: '' });
  });

  test('changed, it is sent with one comma between ids', () => {
    expect(chatIdsOnSubmit(['111', '333'], '', '111,222')).toEqual({ refused: [], adminIds: '111,333' });
  });

  test('an id typed again that is already a chip changes nothing', () => {
    expect(chatIdsOnSubmit(['111', '222'], '222', '111,222')).toEqual({ refused: [], adminIds: undefined });
  });
});
