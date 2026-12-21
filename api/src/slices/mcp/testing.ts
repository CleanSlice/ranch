import type { Request } from 'express';
import { UserRoleTypes } from '#/user/user/domain';
import {
  callerAgentId,
  setCallerAgentStanding,
  setCallerParty,
} from './tooling';

/**
 * For specs only: say who a fake tool request is made for (CLEAN-232).
 *
 * A tool spec builds its request by hand, `{ user: { sub: 'agent:…', roles } }`,
 * and the token alone no longer decides anything: an agent's request that
 * names no party is a guest's. So each spec states the party, the way the MCP
 * handler does for a real call, and reads as what it tests: "the Ranch admin
 * agent on its own schedule", "the same agent answering a User".
 *
 * Each helper marks the request it is given and returns it.
 *
 * What the calling agent is comes from its row, read by the handler once per
 * call (RANCH-79). A spec has no table of agents: its hand-built bearer is
 * where it says which agent this is, `roles: ['Owner']` on an `agent:`
 * subject for the Ranch assistant and anything else for an ordinary agent
 * (there is no agent that is "an Admin": an operator who is not the Owner is
 * the assistant answering an Admin, `asPerson(…, UserRoleTypes.Admin)`).
 * So each helper also notes that row for the request, the way the handler
 * would after reading it (`asAgentRowSays`). This is the only place an
 * agent token's roles are read; no production code does, which
 * `effectiveCaller.spec.ts` and `mcp-tools.handler.spec.ts` hold with a real
 * table of rows.
 */

type RolesBearer = { user?: { roles?: unknown } };

/**
 * Note the calling agent's row as the spec's bearer describes it: the Ranch
 * assistant when the bearer was built with Owner, an ordinary agent
 * otherwise. Nothing for a person's token.
 */
export function asAgentRowSays<T extends Request>(httpRequest: T): T {
  if (callerAgentId(httpRequest) === null) return httpRequest;
  const roles = (httpRequest as unknown as RolesBearer).user?.roles;
  const assistant = Array.isArray(roles) && roles.includes(UserRoleTypes.Owner);
  setCallerAgentStanding(httpRequest, assistant ? 'assistant' : 'agent');
  return httpRequest;
}

/** The same agent after it was deleted: no row, so nobody at all. */
export function asDeletedAgent<T extends Request>(httpRequest: T): T {
  setCallerAgentStanding(httpRequest, 'gone');
  return httpRequest;
}

/** The agent acting for itself: a scheduled job, an administrator it names. */
export function asTrustedAgent<T extends Request>(httpRequest: T): T {
  setCallerParty(httpRequest, { kind: 'trusted' });
  return asAgentRowSays(httpRequest);
}

/** A signed-in console person, as an acting token would prove them. */
export function asPerson<T extends Request>(
  httpRequest: T,
  role: UserRoleTypes,
  userId = 'user-1',
): T {
  setCallerParty(httpRequest, { kind: 'person', userId, role });
  return asAgentRowSays(httpRequest);
}

/** Nobody: a share visitor, a messenger user, a runtime that names no actor. */
export function asGuest<T extends Request>(httpRequest: T): T {
  setCallerParty(httpRequest, { kind: 'guest' });
  return asAgentRowSays(httpRequest);
}

/**
 * A colleague's question (CLEAN-236): the turn this agent runs because
 * another agent handed it a task, for `forUserId` when a person started the
 * chain.
 */
export function asPeer<T extends Request>(
  httpRequest: T,
  opts: { chain?: string[]; connectionId?: string; forUserId?: string } = {},
): T {
  setCallerParty(httpRequest, {
    kind: 'peer',
    chain: opts.chain ?? ['agent-asker'],
    connectionId: opts.connectionId ?? 'connection-1',
    ...(opts.forUserId ? { forUserId: opts.forUserId } : {}),
  });
  return asAgentRowSays(httpRequest);
}
