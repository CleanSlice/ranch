import type { IUserData } from '../domain/user.types';

/**
 * Whether the person looking is an Admin whose own agent access is limited
 * (RANCH-8): an account they create reaches only the agents they see, and an
 * ability they tick for somebody works only there. Read from the viewer's
 * own row; false while that row is not known, which only leaves a note out:
 * the API applies the rule whatever the page shows.
 */
export function isLimitedAdmin(
  viewer: { id: string; role: string } | null | undefined,
  row: Pick<IUserData, 'agentAccess'> | null | undefined,
): boolean {
  if (!viewer || viewer.role !== 'Admin') return false;
  const kind = row?.agentAccess?.kind;
  return kind !== undefined && kind !== 'all';
}
