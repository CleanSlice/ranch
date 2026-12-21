/**
 * What an account that signed itself up reaches (RANCH-85). Anyone may make
 * one while registration is open, so it starts with no agents unless the
 * Owner says otherwise in `auth.signup_agent_access`:
 *
 *   {"mode": "none"}                       no agents (also unset or unreadable)
 *   {"mode": "only", "agentIds": ["…"]}    only these agents
 *   {"mode": "all"}                        every agent, as before RANCH-85
 *
 * Accounts an Owner or Admin creates are not affected: they follow their
 * creator (RANCH-8). An agent the person creates is theirs either way
 * (`allowCreated`), and a public agent's chat on the landing stays open to
 * them as to anyone (`BridleClientWsHandler`).
 */

export const SIGNUP_ACCESS_SETTING = {
  group: 'auth',
  name: 'signup_agent_access',
} as const;

export type SignupAgentAccess =
  | { mode: 'none' }
  | { mode: 'all' }
  | { mode: 'only'; agentIds: string[] };

const NONE: SignupAgentAccess = { mode: 'none' };

/** The stored value as a rule; anything it cannot read is `none`. */
export function signupAccessFrom(raw: unknown): SignupAgentAccess {
  let value = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      return NONE;
    }
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return NONE;
  const o = value as Record<string, unknown>;
  if (o.mode === 'all') return { mode: 'all' };
  if (o.mode !== 'only') return NONE;
  const ids = Array.isArray(o.agentIds)
    ? o.agentIds.filter(
        (id): id is string => typeof id === 'string' && id !== '',
      )
    : [];
  return { mode: 'only', agentIds: [...new Set(ids)] };
}
