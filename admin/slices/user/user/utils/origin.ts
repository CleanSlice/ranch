import { UserOriginTypes, type IUserData } from '../domain/user.types';

/**
 * How an account came to be, as the Users list and the user page say it
 * (RANCH-86).
 */

/** The filter above the Users list: every account, or one origin. */
export type UserOriginFilter = 'all' | UserOriginTypes;

export const USER_ORIGIN_FILTERS: { value: UserOriginFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: UserOriginTypes.Self, label: 'Signed up' },
  { value: UserOriginTypes.Admin, label: 'Created by an admin' },
];

/** The accounts a filter keeps. The setup Owner is under "Created by an admin" too. */
export function filterByOrigin(users: IUserData[], filter: UserOriginFilter): IUserData[] {
  if (filter === 'all') return users;
  if (filter === UserOriginTypes.Admin) {
    return users.filter(
      (u) => u.origin === UserOriginTypes.Admin || u.origin === UserOriginTypes.Setup,
    );
  }
  return users.filter((u) => u.origin === filter);
}

/** How many accounts each filter keeps. */
export function originCounts(users: IUserData[]): Record<UserOriginFilter, number> {
  return {
    all: users.length,
    [UserOriginTypes.Self]: filterByOrigin(users, UserOriginTypes.Self).length,
    [UserOriginTypes.Admin]: filterByOrigin(users, UserOriginTypes.Admin).length,
    [UserOriginTypes.Setup]: filterByOrigin(users, UserOriginTypes.Setup).length,
  };
}

/** One line for the user page: how the account came to be, and by whom. */
export function originLine(user: Pick<IUserData, 'origin' | 'createdBy'>): string {
  switch (user.origin) {
    case UserOriginTypes.Self:
      return 'Signed up through the app';
    case UserOriginTypes.Setup:
      return 'Set up the installation';
    case UserOriginTypes.Admin:
      return user.createdBy?.name ? `Created by ${user.createdBy.name}` : 'Created by an admin';
    default:
      return '—';
  }
}
