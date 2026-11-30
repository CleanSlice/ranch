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

// ── Questions between agents (RANCH-3) ──────────────────────────────────

/** One question from an agent to another, as the server sends it. */
export interface IExchangeWire {
  id: string;
  from: string;
  /** Null when the viewer may not know who was asked. */
  to: string | null;
  /** open | answered | refused | failed | closed. */
  status: string;
  /** Asked in the viewer's own conversation. */
  own: boolean;
}

export interface IExchange {
  id: string;
  from: string;
  to: string | null;
  own: boolean;
  status: string;
  /** When this browser first heard of it (ms). */
  openedAt: number;
  /** When it ended (ms); null while it is open. */
  closedAt: number | null;
}

export type ExchangeMap = Record<string, IExchange>;

/**
 * The shortest time a question is shown. An agent that answers in a tenth
 * of a second would otherwise light a line nobody can see; a little over a
 * second is enough to notice a line and its direction, and short enough that
 * the map is not behind the chat.
 */
export const EXCHANGE_MIN_MS = 1200;

/**
 * How long a question that was refused or failed stays on screen after it
 * ended. It is the one outcome a person has to be told and cannot read from
 * the line going dark, so it gets time to be read.
 */
export const EXCHANGE_FAILED_MS = 3000;

const didFail = (status: string) => status === 'refused' || status === 'failed';

/** How a question is drawn right now; null when it is no longer drawn. */
export function exchangeLook(
  exchange: IExchange,
  now: number,
): 'open' | 'failed' | null {
  if (exchange.closedAt === null) return 'open';
  if (didFail(exchange.status)) {
    return now - exchange.closedAt < EXCHANGE_FAILED_MS ? 'failed' : null;
  }
  return now - exchange.openedAt < EXCHANGE_MIN_MS ? 'open' : null;
}

/** When a closed question stops being drawn (ms); null while it is open. */
export function exchangeGoneAt(exchange: IExchange): number | null {
  if (exchange.closedAt === null) return null;
  return didFail(exchange.status)
    ? exchange.closedAt + EXCHANGE_FAILED_MS
    : Math.max(exchange.closedAt, exchange.openedAt + EXCHANGE_MIN_MS);
}

/** A frame opens a question or says how one ended. */
export function withExchange(
  map: ExchangeMap,
  wire: IExchangeWire,
  now: number,
): ExchangeMap {
  const known = map[wire.id];
  if (wire.status === 'open') {
    if (known && known.closedAt === null) return map;
    return {
      ...map,
      [wire.id]: {
        id: wire.id,
        from: wire.from,
        to: wire.to,
        own: wire.own,
        status: 'open',
        openedAt: now,
        closedAt: null,
      },
    };
  }
  // The end of a question this browser never saw open is not news.
  if (!known || known.closedAt !== null) return map;
  return { ...map, [wire.id]: { ...known, status: wire.status, closedAt: now } };
}

/**
 * A snapshot lists what is open. A question it does not list is over: the
 * console was away when it ended, and the outcome is not known. Ones that
 * already ended here keep their time on screen.
 */
export function exchangesFromSnapshot(
  map: ExchangeMap,
  wires: readonly IExchangeWire[],
  now: number,
): ExchangeMap {
  const next: ExchangeMap = {};
  for (const exchange of Object.values(map)) {
    if (exchange.closedAt !== null) next[exchange.id] = exchange;
  }
  for (let i = 0; i < wires.length; i++) {
    const wire = wires[i];
    if (!wire || wire.status !== 'open') continue;
    const known = map[wire.id];
    next[wire.id] =
      known && known.closedAt === null
        ? known
        : {
            id: wire.id,
            from: wire.from,
            to: wire.to,
            own: wire.own,
            status: 'open',
            openedAt: now,
            closedAt: null,
          };
  }
  return next;
}

/** Without the questions that have had their time on screen. */
export function withoutGoneExchanges(map: ExchangeMap, now: number): ExchangeMap {
  const next: ExchangeMap = {};
  for (const exchange of Object.values(map)) {
    if (exchangeLook(exchange, now) !== null) next[exchange.id] = exchange;
  }
  return next;
}

/**
 * The question this agent has open in the viewer's own conversation, if any:
 * what makes its state "asking", and whom. The newest wins.
 */
export function askedBy(
  map: ExchangeMap,
  agentId: string,
  now: number,
): { exchange: IExchange; look: 'open' | 'failed' } | null {
  let best: { exchange: IExchange; look: 'open' | 'failed' } | null = null;
  for (const exchange of Object.values(map)) {
    if (!exchange.own || exchange.from !== agentId) continue;
    const look = exchangeLook(exchange, now);
    if (!look) continue;
    if (!best || exchange.openedAt >= best.exchange.openedAt) best = { exchange, look };
  }
  return best;
}

/** The agent whose open question this agent is answering, if any. */
export function askerOf(map: ExchangeMap, agentId: string, now: number): string | null {
  let best: IExchange | null = null;
  for (const exchange of Object.values(map)) {
    if (exchange.to !== agentId || exchangeLook(exchange, now) !== 'open') continue;
    if (!best || exchange.openedAt >= best.openedAt) best = exchange;
  }
  return best ? best.from : null;
}

/** An address without its trailing slash, for joining a path onto it. */
export function trimSlash(url: string): string {
  return url.endsWith('/') ? url.slice(0, -1) : url;
}
