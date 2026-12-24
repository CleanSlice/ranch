// When a moment of a turn becomes a browser notification (RANCH-112).
//
// Pure on purpose: no window, no store, so `bun test` runs it.
import type { ActivityMap } from './activityFeed';
import { moreUrgent, turnEvent, type TurnEvents } from './turnEvents';

/** The moments a person is notified of; the start of a turn is not news. */
export type TurnNotices = Exclude<TurnEvents, 'started'>;

/** Off, on, or why it cannot be on. */
export type NoticeStates = 'unsupported' | 'blocked' | 'off' | 'on';

const NOTICES_PREFIX = 'agent:notices:';
const ASKED_PREFIX = 'agent:noticesAsked:';

/** The choice is per account in one browser, like everything the account keeps there. */
export function noticesKey(userId: string | null): string | null {
  return userId ? NOTICES_PREFIX + userId : null;
}

/** Set once this account was asked for the browser's permission, whatever it answered. */
export function askedKey(userId: string | null): string | null {
  return userId ? ASKED_PREFIX + userId : null;
}

/**
 * The browser's window may open by itself once, and only while there is no
 * answer yet: a window closed without one is not to be met on every message.
 */
export function mayAsk(permission: NotificationPermission | null, asked: boolean): boolean {
  return permission === 'default' && !asked;
}

export function noticeState(
  permission: NotificationPermission | null,
  wanted: boolean,
): NoticeStates {
  if (permission === null) return 'unsupported';
  if (permission === 'denied') return 'blocked';
  return wanted && permission === 'granted' ? 'on' : 'off';
}

/**
 * What changed in the feed that is worth a notification. The open agent's
 * own chat knows more than the feed, so the caller leaves that agent out.
 */
export function feedNotices(
  before: ActivityMap,
  now: ActivityMap,
): { agentId: string; event: TurnNotices }[] {
  const out: { agentId: string; event: TurnNotices }[] = [];
  for (const [agentId, activity] of Object.entries(now)) {
    const event = turnEvent(before[agentId]?.kind ?? null, activity.kind);
    if (event && event !== 'started') out.push({ agentId, event });
  }
  return out;
}

/**
 * How long one moment may take to reach every tab. A failed turn is found by
 * a timer in the tab and by the server's own, and a background tab's timers
 * may be a minute late.
 */
const SAME_MOMENT_MS = 5_000;
const SAME_FAILURE_MS = 60_000;

export type NoticeClaims = Record<string, { event: TurnNotices; at: number }>;

/**
 * Every tab hears of every moment; the first to claim it is the one that
 * speaks. Returns the claims to keep, or null when the moment is taken: the
 * same one, or a less urgent telling of it (the feed says "replied" where
 * the chat knows the reply is a question).
 */
export function claimNotice(
  claims: NoticeClaims,
  agentId: string,
  event: TurnNotices,
  now: number,
): NoticeClaims | null {
  const last = claims[agentId];
  if (last) {
    const age = now - last.at;
    if (age < SAME_MOMENT_MS && moreUrgent(last.event, event) === last.event) return null;
    if (event === 'failed' && last.event === 'failed' && age < SAME_FAILURE_MS) return null;
  }
  return { ...claims, [agentId]: { event, at: now } };
}
