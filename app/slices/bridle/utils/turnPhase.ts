// The phase of a conversation's turn, as one word (CLEAN-285).
//
// A person sends a message and waits. What the console knows about that wait
// is spread over a dozen facts: the delivery of the message, whether the
// agent has said anything, the steps it reported, whether text is arriving,
// the watchdog's verdict, the connection. This file folds them into the one
// phase every surface shows, in one order of urgency, so the header, the
// agent's row and the map cannot name different things.
//
// Only what was really reported counts. There is no percentage and no
// remaining time here because the agent sends neither; and a turn that has
// said nothing for a while is called quiet instead of being drawn as busy.
//
// Pure on purpose: no store, no clock. The caller hands in the facts and
// `now`, so `bun test` runs it.

export type TurnPhases =
  | 'idle'
  | 'sending'
  | 'sending_slow'
  | 'waiting'
  | 'step'
  | 'writing'
  | 'quiet'
  | 'done'
  | 'needs_you'
  | 'waiting_decision'
  | 'not_delivered'
  | 'unfinished'
  | 'no_connection'
  | 'agent_offline';

/**
 * How long the agent may say nothing before the turn is called quiet. Well
 * under the 75 s after which the console gives the turn up, so a person is
 * told about the silence long before they are told it failed; and above the
 * few seconds a single slow tool call usually takes, so a normal step does
 * not flicker into "quiet".
 */
export const QUIET_MS = 30_000;

/** The notice the store sets when it gives a silent turn up. */
export const TURN_UNFINISHED_KEY = 'chat.error_turn_unfinished';

export interface ITurnStepFact {
  label: string;
  done: boolean;
}

/** What the store knows about a conversation's turn, as plain data. */
export interface ITurnFacts {
  /** The channel to the hub: 'connecting' | 'connected' | 'offline'. */
  connection: string;
  /** Last `agent_status`; undefined until the hub has sent one. */
  agentOnline: boolean | undefined;
  /**
   * Delivery of the person's newest message while it matters: 'sending',
   * 'slow', 'failed'; null once it was delivered or when there is none.
   */
  delivery: string | null;
  /** A turn is visibly open: pending, an open step list, or arriving text. */
  answering: boolean;
  /** The agent has reported anything at all for this turn. */
  tookTurn: boolean;
  /** Steps the agent reported in this turn, in order. */
  steps: readonly ITurnStepFact[];
  /** Text of the answer is arriving. */
  streaming: boolean;
  /** Key of the conversation's error notice, if any. */
  errorKey: string | null;
  /** Requests for a decision still open in this conversation. */
  pendingRequests: number;
  /** The agent the oldest open request is about; null when there is none. */
  requestAgentId: string | null;
  /** The viewer may answer such a request. */
  canDecide: boolean;
  /** When the person's message was sent (ms); null when no turn is known. */
  startedAt: number | null;
  /** When the last frame of this turn arrived (ms). */
  lastFrameAt: number | null;
}

export interface ITurnView {
  phase: TurnPhases;
  /** The active step's text, exactly as the agent sent it. */
  stepLabel: string | null;
  /** Steps the agent has finished in this turn. */
  stepsDone: number;
  /** A step is in progress right now. */
  stepActive: boolean;
  startedAt: number | null;
  /** Set once the turn is over: what the receipt's time is counted to. */
  endedAt: number | null;
  /** How long the agent has said nothing, while the turn is open. */
  quietMs: number;
}

export const IDLE_TURN: ITurnView = {
  phase: 'idle',
  stepLabel: null,
  stepsDone: 0,
  stepActive: false,
  startedAt: null,
  endedAt: null,
  quietMs: 0,
};

/**
 * The one phase of a turn. The order is the spec's order of urgency
 * (FR-002): no connection, the agent not connected, not finished, waiting
 * for the person, writing, a step, waiting for a reply, sending, idle.
 */
export function turnPhase(facts: ITurnFacts, now: number): ITurnView {
  const sending = facts.delivery === 'sending' || facts.delivery === 'slow';
  const open = facts.answering || sending;

  let stepsDone = 0;
  let active: ITurnStepFact | null = null;
  for (let i = 0; i < facts.steps.length; i++) {
    const step = facts.steps[i];
    if (!step) continue;
    if (step.done) stepsDone += 1;
    else active = step;
  }

  const view: ITurnView = {
    phase: 'idle',
    stepLabel: active ? active.label : null,
    stepsDone,
    stepActive: active !== null,
    startedAt: facts.startedAt,
    endedAt: null,
    quietMs: 0,
  };

  // Nothing can be said about a turn the console cannot hear.
  if (open && facts.connection === 'offline') {
    view.phase = 'no_connection';
    return view;
  }
  if (open && facts.agentOnline === false) {
    view.phase = 'agent_offline';
    return view;
  }

  // The turn stopped, and not because the agent finished it.
  if (facts.delivery === 'failed') {
    view.phase = 'not_delivered';
    view.endedAt = facts.lastFrameAt;
    return view;
  }
  if (!open && facts.errorKey === TURN_UNFINISHED_KEY) {
    view.phase = 'unfinished';
    view.endedAt = facts.lastFrameAt;
    return view;
  }

  // The conversation waits for a person. A viewer who may not decide is
  // told so, and nothing is drawn as their move.
  if (facts.pendingRequests > 0) {
    view.phase = facts.canDecide ? 'needs_you' : 'waiting_decision';
    return view;
  }

  if (open) {
    if (facts.delivery === 'sending') {
      view.phase = 'sending';
      return view;
    }
    if (facts.delivery === 'slow') {
      view.phase = 'sending_slow';
      return view;
    }
    const quietMs =
      facts.lastFrameAt === null ? 0 : Math.max(0, now - facts.lastFrameAt);
    if (quietMs >= QUIET_MS) {
      view.phase = 'quiet';
      view.quietMs = quietMs;
      return view;
    }
    if (facts.streaming) view.phase = 'writing';
    else if (active) view.phase = 'step';
    else view.phase = 'waiting';
    return view;
  }

  // Over, and the agent did take it: the receipt.
  if (facts.tookTurn && facts.startedAt !== null) {
    view.phase = 'done';
    view.endedAt = facts.lastFrameAt;
    return view;
  }

  return view;
}

/** Whole seconds a turn has run, or ran: what the header's clock shows. */
export function turnSeconds(view: ITurnView, now: number): number {
  if (view.startedAt === null) return 0;
  const until = view.endedAt ?? now;
  return Math.max(0, Math.floor((until - view.startedAt) / 1000));
}

/**
 * Seconds as a clock: `0:07`, `12:05`, `1:02:03`. Digits and colons only, so
 * it reads the same in every language and needs no formatter.
 */
export function turnClock(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const two = (n: number) => (n < 10 ? `0${n}` : String(n));
  return h > 0 ? `${h}:${two(m)}:${two(s)}` : `${m}:${two(s)}`;
}
