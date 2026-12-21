import { describe, expect, test } from 'bun:test';
import {
  UserOriginTypes,
  UserRoleTypes,
  UserStatusTypes,
  type IUserData,
} from '../domain/user.types';
import { filterByOrigin, originCounts, originLine } from './origin';

const user = (id: string, origin: UserOriginTypes | null, creator?: string): IUserData => ({
  id,
  name: id,
  email: `${id}@x.test`,
  initials: 'X',
  role: UserRoleTypes.User,
  status: UserStatusTypes.Active,
  origin,
  createdBy: creator ? { id: `user-${creator}`, name: creator } : null,
  createdAt: '',
  agentAccess: null,
});

const users = [
  user('a', UserOriginTypes.Self),
  user('b', UserOriginTypes.Admin, 'Olga'),
  user('c', UserOriginTypes.Setup),
  user('d', null),
];

describe('how an account came to be (RANCH-86)', () => {
  test('keeps every account under All', () => {
    expect(filterByOrigin(users, 'all').length).toBe(4);
  });

  test('keeps the sign-ups under Signed up', () => {
    expect(filterByOrigin(users, UserOriginTypes.Self).map((u) => u.id)).toEqual(['a']);
  });

  test('counts the setup Owner as created by an admin', () => {
    expect(filterByOrigin(users, UserOriginTypes.Admin).map((u) => u.id)).toEqual(['b', 'c']);
  });

  test('counts each filter', () => {
    expect(originCounts(users)).toEqual({ all: 4, self: 1, admin: 2, setup: 1 });
  });

  test('says how each one came to be, naming the creator when known', () => {
    expect(originLine(users[0])).toBe('Signed up through the app');
    expect(originLine(users[1])).toBe('Created by Olga');
    expect(originLine(user('e', UserOriginTypes.Admin))).toBe('Created by an admin');
    expect(originLine(users[2])).toBe('Set up the installation');
    expect(originLine(users[3])).toBe('—');
  });
});
