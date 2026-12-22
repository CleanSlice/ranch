import { describe, expect, test } from 'bun:test';
import { TemplateAccessMapper } from './templateAccess.mapper';

const mapper = new TemplateAccessMapper();

const answer = {
  followsRole: false,
  templates: [
    { id: 't1', name: 'Support', audience: 'users', source: 'role' },
    { id: 't3', name: 'Sales', audience: 'admins', source: 'added' },
  ],
  removed: [{ id: 't2', name: 'Research', audience: 'users', needed: true }],
  added: [{ id: 't3', name: 'Sales', audience: 'admins', needed: false }],
  version: '2026-12-11T15:00:00.000Z',
};

describe('TemplateAccessMapper.toAccess', () => {
  test('reads the contract’s answer, keyed by the account it was asked for', () => {
    expect(mapper.toAccess('u1', answer)).toEqual({
      userId: 'u1',
      followsRole: false,
      templates: [
        { id: 't1', name: 'Support', audience: 'users', source: 'role' },
        { id: 't3', name: 'Sales', audience: 'admins', source: 'added' },
      ],
      added: [{ id: 't3', name: 'Sales', audience: 'admins', needed: false }],
      removed: [{ id: 't2', name: 'Research', audience: 'users', needed: true }],
      version: '2026-12-11T15:00:00.000Z',
    });
  });

  test('an answer without its three lists is not an answer', () => {
    expect(mapper.toAccess('u1', null)).toBe(null);
    expect(mapper.toAccess('u1', [])).toBe(null);
    expect(mapper.toAccess('u1', { ...answer, removed: undefined })).toBe(null);
    expect(mapper.toAccess('u1', { ...answer, templates: 'all' })).toBe(null);
    expect(mapper.toAccess('', answer)).toBe(null);
  });

  test('rows without an id are dropped; unknown values read as the narrow ones', () => {
    const access = mapper.toAccess('u1', {
      followsRole: 'yes',
      templates: [{ id: 't1', audience: 'everyone', source: 'gift' }, { name: 'no id' }, null],
      added: [{ id: 't4', name: 'X', audience: 'users' }, { id: '' }],
      removed: [],
      version: '',
    });
    expect(access).toEqual({
      userId: 'u1',
      followsRole: false,
      templates: [{ id: 't1', name: 't1', audience: 'private', source: 'role' }],
      // `needed` unreadable: counted as needed, never offered for clearing.
      added: [{ id: 't4', name: 'X', audience: 'users', needed: true }],
      removed: [],
      version: null,
    });
  });
});

describe('TemplateAccessMapper.toRemovalAgents', () => {
  test('reads the agents a 409 names and drops the unreadable', () => {
    expect(
      mapper.toRemovalAgents([
        { id: 'a1', name: 'Helper', templateId: 't2' },
        { id: 'a2', templateId: 't2' },
        { name: 'no id' },
        'a3',
      ]),
    ).toEqual([
      { id: 'a1', name: 'Helper', templateId: 't2' },
      { id: 'a2', name: 'a2', templateId: 't2' },
    ]);
    expect(mapper.toRemovalAgents(undefined)).toEqual([]);
  });
});

describe('TemplateAccessMapper.toSetDto', () => {
  test('sends each id once, and `agents` only when decided', () => {
    expect(mapper.toSetDto({ added: ['t3', 't3'], removed: ['t2'], version: null })).toEqual({
      added: ['t3'],
      removed: ['t2'],
      version: null,
    });
    expect(mapper.toSetDto({ added: [], removed: ['t2'], version: 'v', agents: 'deny' })).toEqual({
      added: [],
      removed: ['t2'],
      version: 'v',
      agents: 'deny',
    });
  });
});
