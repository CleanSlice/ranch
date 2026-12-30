import { isIPv6 } from 'node:net';

/**
 * A day's allowance per visitor (RANCH-55). An agent's own limits are one
 * allowance shared by everyone who talks to it, so one person with a script
 * could use up the day and leave the landing's demo answering nobody. This is
 * a second allowance, per visitor without an account: the anonymous visitor
 * of a public agent and the guest of a share link. Signed-in people, operators
 * and agents are not counted here; the agent's limits still cap the total.
 *
 * A visitor is their address as the API sees it behind its trusted proxies
 * (setup/proxy/trust-proxy.ts): browsers and private windows on one machine
 * share it, and a VPN is the accepted residual risk. Nothing more is used to
 * tell visitors apart — no fingerprint, no cookie as identity.
 *
 * A person who writes to an agent's bot on a messenger has no address here:
 * they are the messenger's name and their number there (RANCH-126). They are
 * counted only where the agent answers everyone, and per person, because a
 * group is one chat: thirty a day for a whole group would stop it by noon.
 *
 * The address, or the number, is held in memory only, for as long as its
 * window needs it, keyed together with the agent. It is never written to the
 * database or a transcript, never logged and never shown. A restart of the
 * API forgets every count, which an abuse guard can afford.
 *
 * One number for the whole installation, the setting
 * `integrations.visitor_messages_per_day`: unset is the default, 0 is off.
 */

export const VISITOR_LIMIT_SETTING = {
  group: 'integrations',
  name: 'visitor_messages_per_day',
} as const;

/**
 * Unset reads as this. Generous for an office behind one address, little for
 * a script.
 */
export const DEFAULT_VISITOR_MESSAGES_PER_DAY = 30;

const DAY_MS = 24 * 60 * 60_000;

/**
 * The visitor an address stands for, the same whichever way it arrived:
 * an IPv4 address as itself (also when carried as IPv6, `::ffff:1.2.3.4`),
 * an IPv6 address as its /64 — one subscriber line is handed a whole /64
 * and could take a fresh address from it for every message. Lower case and
 * expanded, so two spellings of one address are one visitor.
 */
export function visitorKeyOf(address: string): string {
  const text = address.trim().toLowerCase();
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (mapped) return mapped[1];
  if (!isIPv6(text.split('%')[0])) return text;
  return `${expandIPv6(text).slice(0, 4).join(':')}::/64`;
}

/** The eight groups of an IPv6 address, `::` filled in, zone left off. */
function expandIPv6(address: string): string[] {
  const bare = address.split('%')[0];
  const [head, tail] = bare.includes('::')
    ? bare.split('::')
    : [bare, undefined];
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const fill: string[] =
    tail === undefined
      ? []
      : new Array<string>(8 - left.length - right.length).fill('0');
  return [...left, ...fill, ...right].map((g) => g.replace(/^0+(?=.)/, ''));
}

/** A person on a messenger: its name, and their number there. */
export interface IMessengerVisitor {
  channel: string;
  from: string;
}

/** Who a visitor without an account is: an address, or a person on a messenger. */
export type Visitor = string | IMessengerVisitor;

/**
 * The visitor a person on a messenger stands for. It can never be an
 * address's key: `visitorKeyOf` trims what it is given, so nothing it
 * answers begins with a line break, and this always does. No address,
 * however it is spelled, uses up a person's day, or a person an address's.
 */
export function messengerVisitorKey(visitor: IMessengerVisitor): string {
  return `\n${visitor.channel}\n${visitor.from}`;
}

/** The day's allowance a stored setting gives; null when it is off. */
export function visitorCapFrom(raw: string | null | undefined): number | null {
  const text = (raw ?? '').trim();
  if (text === '') return DEFAULT_VISITOR_MESSAGES_PER_DAY;
  if (!/^\d+$/.test(text)) return DEFAULT_VISITOR_MESSAGES_PER_DAY;
  const value = Number(text);
  return value === 0 ? null : value;
}

export type VisitorDecision =
  | { admitted: true }
  | { admitted: false; retryAfterMs: number; window: 'visitor' };

/**
 * Accepted requests per agent and visitor over the last day. Only what was
 * accepted counts: a refused message costs the visitor nothing.
 */
export class VisitorLog {
  private readonly logs = new Map<string, number[]>();

  private static keyOf(agentId: string, visitor: Visitor): string {
    return `${agentId}\n${
      typeof visitor === 'string'
        ? visitorKeyOf(visitor)
        : messengerVisitorKey(visitor)
    }`;
  }

  /** May this visitor send one more? Records nothing. */
  decide(
    agentId: string,
    visitor: Visitor,
    cap: number | null,
    now: number,
  ): VisitorDecision {
    if (cap === null) return { admitted: true };
    const log = this.logs.get(VisitorLog.keyOf(agentId, visitor));
    if (!log) return { admitted: true };
    trim(log, now);
    if (log.length < cap) return { admitted: true };
    // Room comes back when the oldest of the last `cap` falls out of the day.
    const oldest = log[log.length - cap];
    return {
      admitted: false,
      retryAfterMs: Math.max(1, oldest + DAY_MS - now),
      window: 'visitor',
    };
  }

  /** The request was accepted: count it. */
  record(agentId: string, visitor: Visitor, now: number): void {
    const key = VisitorLog.keyOf(agentId, visitor);
    const log = this.logs.get(key);
    if (log) log.push(now);
    else this.logs.set(key, [now]);
  }

  /** Forgets the visitors whose day has passed. */
  sweep(now: number): void {
    for (const [key, log] of this.logs) {
      trim(log, now);
      if (log.length === 0) this.logs.delete(key);
    }
  }

  /** How many visitors are held, for a spec. */
  get size(): number {
    return this.logs.size;
  }
}

function trim(log: number[], now: number): void {
  let drop = 0;
  while (drop < log.length && log[drop] <= now - DAY_MS) drop += 1;
  if (drop > 0) log.splice(0, drop);
}
