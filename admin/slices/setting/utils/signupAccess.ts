/**
 * What an account that signed itself up reaches (RANCH-85), as the Auth
 * settings page reads and writes `auth.signup_agent_access`. The API reads
 * the same value the same way: unset or unreadable is no agents.
 */

export type SignupAccessMode = 'none' | 'only' | 'all';

export interface ISignupAccess {
  mode: SignupAccessMode;
  agentIds: string[];
}

export const SIGNUP_ACCESS_KEY = { group: 'auth', name: 'signup_agent_access' } as const;

export const SIGNUP_ACCESS_OPTIONS: { value: SignupAccessMode; label: string; hint: string }[] = [
  {
    value: 'none',
    label: 'No agents',
    hint: 'They see nothing until you give them agents in Users → Agent access, or they create their own.',
  },
  {
    value: 'only',
    label: 'Only these agents',
    hint: 'They reach the agents ticked below, and the ones they create.',
  },
  {
    value: 'all',
    label: 'Every agent',
    hint: 'As before: anyone who signs up can chat with every agent, private ones included.',
  },
];

export function signupAccessFrom(raw: unknown): ISignupAccess {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return { mode: 'none', agentIds: [] };
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return { mode: 'none', agentIds: [] };
  }
  const o = value as Record<string, unknown>;
  if (o.mode === 'all') return { mode: 'all', agentIds: [] };
  if (o.mode !== 'only') return { mode: 'none', agentIds: [] };
  const ids = Array.isArray(o.agentIds)
    ? o.agentIds.filter((id): id is string => typeof id === 'string' && id !== '')
    : [];
  return { mode: 'only', agentIds: [...new Set(ids)] };
}

/** What is stored: the list only with `only`. */
export function signupAccessValue(access: ISignupAccess): Record<string, unknown> {
  return access.mode === 'only'
    ? { mode: 'only', agentIds: [...new Set(access.agentIds)] }
    : { mode: access.mode };
}
