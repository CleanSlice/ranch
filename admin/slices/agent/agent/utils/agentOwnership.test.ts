import { describe, expect, test } from 'bun:test';
import {
  agentCreator,
  creatorInitials,
  creatorText,
  effectiveOwnerFilter,
  filterByOwner,
  ownAgents,
  ownerMark,
  ownerMarkText,
  viewsAsMine,
} from './agentOwnership';

// Twin of app/slices/agent/utils/agentOwnership.test.ts.
const anna = { name: 'Anna Kovacs', email: 'anna@ranch.test' };

describe('creatorInitials', () => {
  test('two words give two letters', () => {
    expect(creatorInitials('Dmitriy Zhuk')).toBe('DZ');
    expect(creatorInitials('  anna  maria  kovacs ')).toBe('AM');
  });

  test('a login or an email is split where a name would be', () => {
    expect(creatorInitials('access-admin')).toBe('AA');
    expect(creatorInitials('d.zhuk@ranch.test')).toBe('DZ');
  });

  test('one word gives one letter, nothing gives a question mark', () => {
    expect(creatorInitials('maksym')).toBe('M');
    expect(creatorInitials('  ')).toBe('?');
  });
});

describe('agentCreator', () => {
  test('the viewer’s own agent is theirs, whoever else is named', () => {
    expect(agentCreator({ createdByMe: true, createdBy: anna }, 'Admin')).toEqual({ kind: 'mine' });
    expect(agentCreator({ createdByMe: true, createdBy: null }, 'Admin')).toEqual({ kind: 'mine' });
  });

  test('the Owner is told nothing about an agent they created (RANCH-54)', () => {
    expect(agentCreator({ createdByMe: true, createdBy: anna }, 'Owner')).toBe(null);
    expect(agentCreator({ createdByMe: true, createdBy: null }, 'Owner')).toBe(null);
  });

  test('somebody else’s: the name, or the email when there is no name', () => {
    for (const role of ['Owner', 'Admin']) {
      expect(agentCreator({ createdByMe: false, createdBy: anna }, role)).toEqual({
        kind: 'other',
        name: 'Anna Kovacs',
        initials: 'AK',
      });
    }
    expect(agentCreator({ createdBy: { name: null, email: 'anna@ranch.test' } }, 'Admin')).toEqual({
      kind: 'other',
      name: 'anna@ranch.test',
      initials: 'AR',
    });
  });

  test('nobody recorded, and an account that is gone', () => {
    expect(agentCreator({ createdBy: null }, 'Admin')).toEqual({ kind: 'unknown' });
    expect(agentCreator({}, 'Owner')).toEqual({ kind: 'unknown' });
    expect(agentCreator({ createdBy: { name: null, email: null } }, 'Admin')).toEqual({
      kind: 'removed',
    });
  });
});

describe('what the header and the badge say', () => {
  test('the header line, one wording per state', () => {
    expect(creatorText({ kind: 'mine' })).toBe('Your agent');
    expect(creatorText({ kind: 'other', name: 'Anna Kovacs', initials: 'AK' })).toBe('by Anna Kovacs');
    expect(creatorText({ kind: 'unknown' })).toBe('creator not recorded');
    expect(creatorText({ kind: 'removed' })).toBe('created by a removed account');
  });

  test('a badge for one’s own and for a named creator, none otherwise', () => {
    expect(ownerMark({ createdByMe: true }, 'Admin')).toEqual({ kind: 'mine' });
    expect(ownerMark({ createdBy: anna }, 'Admin')?.kind).toBe('other');
    // No backfill: an agent with no recorded creator is unmarked.
    expect(ownerMark({ createdBy: null }, 'Admin')).toBe(null);
    expect(ownerMark({ createdBy: { name: null, email: null } }, 'Admin')).toBe(null);
  });

  test('the Owner: no badge on their own, initials on somebody else’s', () => {
    expect(ownerMark({ createdByMe: true, createdBy: anna }, 'Owner')).toBe(null);
    expect(ownerMark({ createdBy: anna }, 'Owner')?.kind).toBe('other');
  });

  test('the badge in words, for the row’s name', () => {
    expect(ownerMarkText({ kind: 'mine' })).toBe('created by you');
    expect(ownerMarkText({ kind: 'other', name: 'Anna Kovacs', initials: 'AK' })).toBe(
      'created by Anna Kovacs',
    );
  });
});

describe('the filter', () => {
  const list: { id: string; createdByMe?: boolean }[] = [
    { id: 'a', createdByMe: false },
    { id: 'b', createdByMe: true },
    { id: 'c', createdByMe: true },
    { id: 'd' },
  ];

  test('"mine" is read off the records, in their order', () => {
    expect(ownAgents(list, 'Admin').map((a) => a.id)).toEqual(['b', 'c']);
    expect(filterByOwner(list, 'mine', 'Admin').map((a) => a.id)).toEqual(['b', 'c']);
    expect(filterByOwner(list, 'all', 'Admin').map((a) => a.id)).toEqual(['a', 'b', 'c', 'd']);
  });

  test('the Owner has nothing of their own, so the list is never split', () => {
    expect(viewsAsMine({ createdByMe: true }, 'Owner')).toBe(false);
    expect(viewsAsMine({ createdByMe: true }, 'Admin')).toBe(true);
    expect(ownAgents(list, 'Owner')).toEqual([]);
    expect(filterByOwner(list, 'mine', 'Owner')).toEqual([]);
    expect(effectiveOwnerFilter('mine', ownAgents(list, 'Owner').length)).toBe('all');
  });

  test('"Mine" with nothing of one’s own is "All"', () => {
    expect(effectiveOwnerFilter('mine', 2)).toBe('mine');
    expect(effectiveOwnerFilter('mine', 0)).toBe('all');
    expect(effectiveOwnerFilter('all', 2)).toBe('all');
  });
});
