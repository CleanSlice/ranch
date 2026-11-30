/**
 * What the agent list says about one agent for one person (CLEAN-285).
 *
 * Nothing here is stored. A state is derived, each time it is asked for, from
 * facts other parts of the system already keep: the hub knows whether a turn
 * is open and roughly what it is doing; the conversation index knows who
 * spoke last and when, and when the person last looked. A table of states
 * would be a second truth to keep equal to these (docs/statistics.md).
 *
 * Pure: no hub, no database, no clock.
 */
import type { HubTurnPhases } from '../domain/turnPhase';

/** The kinds this server sends. A console shows an unknown one as general work. */
export type ActivityKinds =
  | 'waiting'
  | 'analysing'
  | 'writing'
  | 'asking'
  | 'new_reply'
  | 'unfinished';

export interface IAgentActivity {
  agentId: string;
  kind: ActivityKinds;
  /** When this state began (ms). */
  since: number;
}

/**
 * How long after the person's last message, with no turn open and no answer,
 * the turn is called unfinished. The hub's own limit: past 75 s of silence
 * neither side waits any longer. Before that, "no open turn" may only mean
 * that the answer's index row has not been written yet.
 */
export const UNFINISHED_AFTER_MS = 75_000;

export interface IActivityFacts {
  agentId: string;
  /** The open turn, as the hub tells it; null when none is open. */
  turn: { phase: HubTurnPhases; since: number } | null;
  /** The agent has a question to another agent open in this conversation. */
  asking?: boolean;
  /** The conversation's last message, if the person has not seen it. */
  unseen: { lastRole: string | null; lastMessageAt: number } | null;
  now: number;
}

/** The one state shown, or null: nothing to report, and nothing is lit. */
export function activityOf(facts: IActivityFacts): IAgentActivity | null {
  const { agentId, turn, unseen, now } = facts;
  // An open turn is what is happening now; old news waits behind it.
  // A turn with a question to another agent open is waiting on that agent,
  // whatever it was doing when it asked (RANCH-3).
  if (turn) {
    return {
      agentId,
      kind: facts.asking ? 'asking' : turn.phase,
      since: turn.since,
    };
  }
  if (!unseen) return null;
  if (unseen.lastRole === 'assistant') {
    return { agentId, kind: 'new_reply', since: unseen.lastMessageAt };
  }
  if (
    unseen.lastRole === 'user' &&
    now - unseen.lastMessageAt >= UNFINISHED_AFTER_MS
  ) {
    return { agentId, kind: 'unfinished', since: unseen.lastMessageAt };
  }
  return null;
}
