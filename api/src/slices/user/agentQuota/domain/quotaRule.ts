/**
 * How many agents a User may own (RANCH-62, specs/048).
 *
 * With no row for the User role, a User may own none: agent creation is new
 * for Users, and an upgrade must not open it to anybody. The Owner opens it by
 * setting the role's number (Settings → Agents).
 */
export const DEFAULT_USER_AGENT_QUOTA = 0;

/**
 * The highest number a person can type. It only catches typing mistakes
 * (an extra zero); it is far above what any installation's cluster runs.
 */
export const MAX_AGENT_QUOTA = 1000;

export type QuotaSourceTypes = 'role' | 'user';

export interface IQuotaInForce {
  quota: number;
  source: QuotaSourceTypes;
  roleQuota: number;
}

export function quotaInForce(
  userQuota: number | null | undefined,
  roleQuota: number | null | undefined,
): IQuotaInForce {
  const role = roleQuota ?? DEFAULT_USER_AGENT_QUOTA;
  return typeof userQuota === 'number'
    ? { quota: userQuota, source: 'user', roleQuota: role }
    : { quota: role, source: 'role', roleQuota: role };
}

/** How many agents past the quota a User owns; 0 when within it. */
export function overBy(owned: number, quota: number): number {
  return Math.max(0, owned - quota);
}

export function isValidQuota(v: unknown): v is number {
  return (
    Number.isInteger(v) &&
    (v as number) >= 0 &&
    (v as number) <= MAX_AGENT_QUOTA
  );
}
