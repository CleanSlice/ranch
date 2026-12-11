import { describe, expect, test } from 'bun:test';
import type { ITemplateAccessData } from '../domain/templateAccess.types';
import {
  addTemplate,
  clearAddedTemplate,
  clearRemovedTemplate,
  isTemplateDraftDirty,
  takeTemplateAway,
  templateCountLine,
  templateDraftOf,
  templateExceptionsLine,
  templateRowsOf,
} from './templateAccess';

const follows: ITemplateAccessData = {
  userId: 'u1',
  followsRole: true,
  templates: [
    { id: 'a', name: 'A', audience: 'users', source: 'role' },
    { id: 'b', name: 'B', audience: 'users', source: 'role' },
  ],
  added: [],
  removed: [],
  version: null,
};

const known = (id: string) =>
  id === 'c' ? { name: 'C', audience: 'admins' as const } : undefined;

describe('template access draft', () => {
  test('the spec’s test: add C, take B away — two exceptions, A and C', () => {
    let draft = templateDraftOf(follows);
    draft = addTemplate(follows, draft, 'c');
    draft = takeTemplateAway(follows, draft, 'b');
    expect(draft).toEqual({ added: ['c'], removed: ['b'] });
    expect(isTemplateDraftDirty(follows, draft)).toBe(true);
    const rows = templateRowsOf(follows, draft, known);
    expect(rows.gets.map((r) => [r.id, r.source, r.pending])).toEqual([
      ['a', 'role', false],
      ['c', 'added', true],
    ]);
    expect(rows.taken.map((r) => [r.id, r.name, r.pending])).toEqual([['b', 'B', true]]);
  });

  test('a template is never in both lists', () => {
    let draft = takeTemplateAway(follows, templateDraftOf(follows), 'b');
    draft = addTemplate(follows, draft, 'b');
    // The role gives B: giving it back clears the exception, adds nothing.
    expect(draft).toEqual({ added: [], removed: [] });
    expect(isTemplateDraftDirty(follows, draft)).toBe(false);
  });

  test('exceptions that no longer change anything are marked and can be cleared', () => {
    const saved: ITemplateAccessData = {
      ...follows,
      followsRole: false,
      added: [{ id: 'a', name: 'A', audience: 'users', needed: false }],
      removed: [{ id: 'z', name: 'Z', audience: 'admins', needed: false }],
    };
    const draft = templateDraftOf(saved);
    const rows = templateRowsOf(saved, draft, known);
    expect(rows.gets.find((r) => r.id === 'a')?.unneeded).toBe(true);
    expect(rows.taken).toEqual([
      { id: 'z', name: 'Z', audience: 'admins', pending: false, unneeded: true },
    ]);
    const cleared = clearRemovedTemplate(clearAddedTemplate(draft, 'a'), 'z');
    expect(cleared).toEqual({ added: [], removed: [] });
    // Clearing an unneeded take-away does not hand the template back.
    expect(templateRowsOf(saved, cleared, known).gets.map((r) => r.id)).toEqual(['a', 'b']);
  });

  test('the card’s lines', () => {
    expect(templateExceptionsLine(follows)).toBe('Follows the User role');
    expect(templateCountLine(follows)).toBe('2 templates');
    const one = { ...follows, followsRole: false, removed: [{ id: 'b', name: 'B', audience: 'users' as const, needed: true }] };
    expect(templateExceptionsLine(one)).toBe('1 exception');
  });
});
