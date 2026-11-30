/**
 * The coarse phase of a conversation's turn, as the hub can tell it
 * (CLEAN-285). The hub already keeps three facts per conversation: a message
 * was handed to the agent and nothing ending the turn has come back, a step
 * list is open, a stream is open. This folds them into the one word the
 * activity feed sends to a person's list of agents.
 *
 * Coarse on purpose. The step's text and the arriving text stay on the
 * conversation's own socket; the list only needs to know whether an agent is
 * working and, roughly, on what.
 *
 * Pure: no hub, no clock.
 */
export type HubTurnPhases = 'waiting' | 'analysing' | 'writing';

export interface IHubTurnFacts {
  /** A message is with the agent and nothing ending the turn came back. */
  awaiting: boolean;
  /** The agent has an open step list for this conversation. */
  thinking: boolean;
  /** Streams that started and have not ended. */
  openStreams: number;
}

/** Null when no turn is open. Text arriving outranks steps, steps outrank waiting. */
export function hubTurnPhase(facts: IHubTurnFacts): HubTurnPhases | null {
  if (facts.openStreams > 0) return 'writing';
  if (facts.thinking) return 'analysing';
  if (facts.awaiting) return 'waiting';
  return null;
}
