// Shared helpers of the RANCH-8 checks (specs/042-audit-access-holes): the
// audit's five findings, each reproduced against the running API.
//
// The scripts assert the fixed behaviour. Run against a build from before
// the fix, the checks named "audit:" are the audit's reproductions and fail
// (SC-007); against the fixed build they pass.
//
// Prints no secret and writes none to disk: tokens are signed here with the
// local JWT_SECRET of api/.env, as the API signs them, and live in memory.
import { ADMIN_USER, AGENTS, API, OWNER, USER, USER2, accountId, agentServiceToken, api, apiEnv, mcpAs, requireFromApi, tokenFor } from './lib.mjs';

export const jwt = requireFromApi('jsonwebtoken');

/** The claims of a token this script holds; never printed. */
export const claimsOf = (token) => jwt.decode(token) ?? {};

/** Sign a payload the way the API does (same secret, same library). */
export function sign(payload, expiresIn = '15m') {
  if (!apiEnv.JWT_SECRET) throw new Error('JWT_SECRET is missing in api/.env');
  return jwt.sign(payload, apiEnv.JWT_SECRET, { expiresIn });
}

/**
 * The acting token the hub mints for a console person's message to
 * `agentId` (ActingPartyService), from that person's own console session.
 */
export async function actingFor(who, agentId) {
  const c = claimsOf(await tokenFor(who));
  return sign({ sub: c.sub, email: '', roles: [], sid: c.sid, typ: 'acting', aud: `agent:${agentId}` }, '60m');
}

/**
 * An MCP client as the Ranch assistant's runtime is one, acting for `who`:
 * the assistant's service token (Owner) and `who`'s acting token in `_meta`.
 */
export async function assistantFor(who) {
  return mcpAs(agentServiceToken(AGENTS.ranch.id), { kind: 'person', token: await actingFor(who, AGENTS.ranch.id) });
}

/** The parsed body of a tool answer, or null when it is not JSON. */
export function answer(result) {
  try {
    return JSON.parse(result.text);
  } catch {
    return null;
  }
}

/** A raw fetch with one bearer; `{ status, text, json }`. */
export async function withBearer(path, token, { method = 'GET', body, headers = {} } = {}) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: {
      ...(token ? { authorization: `Bearer ${token}` } : {}),
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: res.status, text, json };
}

/** The ids of the seeded accounts. */
export async function seededIds() {
  return {
    owner: await accountId(OWNER),
    admin: await accountId(ADMIN_USER),
    user: await accountId(USER),
    user2: await accountId(USER2),
  };
}

/** Puts the limited Admin back to alpha + bravo, as seed.mjs leaves it. */
export async function restoreAdminLists(adminId) {
  const view = (await api(`/users/${adminId}/agent-access`, { as: OWNER })).body;
  return api(`/users/${adminId}/agent-access`, {
    method: 'PUT',
    as: OWNER,
    body: { allowed: [AGENTS.a.id, AGENTS.b.id], denied: [], version: view?.version ?? null },
  });
}

/** Sets the limited Admin's lists to `allowed` only. */
export async function limitAdminTo(adminId, allowed) {
  const view = (await api(`/users/${adminId}/agent-access`, { as: OWNER })).body;
  return api(`/users/${adminId}/agent-access`, {
    method: 'PUT',
    as: OWNER,
    body: { allowed, denied: [], version: view?.version ?? null, confirmOpen: true },
  });
}
