// What the server's feed says about each agent, as plain data (CLEAN-285).
//
// The feed speaks of every agent a person has, whether its chat is open or
// not: working, a reply they have not seen, a turn that was not finished. A
// snapshot is the whole picture; a frame changes one agent. This file is the
// rules for keeping that picture; `stores/activity.ts` holds it.
//
// Pure on purpose: no socket, no store, so `bun test` runs it.
import type { IFeedActivity } from './indicator';

export type ActivityMap = Record<string, IFeedActivity>;

/** One agent as the server sends it; `kind: null` clears it. */
export interface IActivityWire {
  agentId: string;
  kind: string | null;
  /** ISO 8601; null with `kind: null`. */
  since: string | null;
}

/**
 * Kinds that say a turn is running right now. They are only true while the
 * feed is connected: without it nobody would say the turn ended, and a row
 * would go on claiming work that is long over.
 */
const TURN_KINDS = new Set(['waiting', 'analysing', 'writing', 'asking']);

/**
 * How long the feed may be gone before running turns are dropped from the
 * picture. Twice the five seconds the list is allowed to be behind, so one
 * missed reconnect does not blank it.
 */
export const FEED_LOST_MS = 10_000;

function toActivity(wire: IActivityWire): IFeedActivity | null {
  if (!wire.kind) return null;
  const at = wire.since ? Date.parse(wire.since) : NaN;
  return { kind: wire.kind, since: Number.isNaN(at) ? null : at };
}

/** A snapshot replaces everything: an agent it does not name has nothing to report. */
export function fromSnapshot(agents: readonly IActivityWire[]): ActivityMap {
  const next: ActivityMap = {};
  for (let i = 0; i < agents.length; i++) {
    const wire = agents[i];
    if (!wire) continue;
    const activity = toActivity(wire);
    if (activity) next[wire.agentId] = activity;
  }
  return next;
}

/** A frame changes one agent and leaves the others as they are. */
export function withFrame(map: ActivityMap, wire: IActivityWire): ActivityMap {
  const next = { ...map };
  const activity = toActivity(wire);
  if (activity) next[wire.agentId] = activity;
  else delete next[wire.agentId];
  return next;
}

/**
 * The feed has been gone too long: what was running is no longer known to
 * be. What is not about a running turn (an unseen reply, an unfinished turn)
 * stays: it was true when it was said and only the person can change it.
 */
export function withoutTurns(map: ActivityMap): ActivityMap {
  const next: ActivityMap = {};
  for (const [agentId, activity] of Object.entries(map)) {
    if (!TURN_KINDS.has(activity.kind)) next[agentId] = activity;
  }
  return next;
}

/** An address without its trailing slash, for joining a path onto it. */
export function trimSlash(url: string): string {
  return url.endsWith('/') ? url.slice(0, -1) : url;
}
