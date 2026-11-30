import { describe, expect, test } from 'bun:test';
import {
  QUIET_MS,
  TURN_UNFINISHED_KEY,
  turnClock,
  turnPhase,
  turnSeconds,
  type ITurnFacts,
} from './turnPhase';

const T0 = 1_000_000;

/** A conversation with nothing going on; a test changes what it is about. */
function facts(over: Partial<ITurnFacts> = {}): ITurnFacts {
  return {
    connection: 'connected',
    agentOnline: true,
    delivery: null,
    answering: false,
    tookTurn: false,
    steps: [],
    streaming: false,
    errorKey: null,
    pendingRequests: 0,
    requestAgentId: null,
    canDecide: false,
    startedAt: null,
    lastFrameAt: null,
    ...over,
  };
}

describe('a turn from send to receipt', () => {
  test('nothing sent: idle', () => {
    expect(turnPhase(facts(), T0).phase).toBe('idle');
  });

  test('the message is on its way', () => {
    const view = turnPhase(
      facts({ delivery: 'sending', answering: true, startedAt: T0, lastFrameAt: T0 }),
      T0 + 500,
    );
    expect(view.phase).toBe('sending');
    expect(view.startedAt).toBe(T0);
  });

  test('still on its way after five seconds', () => {
    const view = turnPhase(
      facts({ delivery: 'slow', answering: true, startedAt: T0, lastFrameAt: T0 }),
      T0 + 6_000,
    );
    expect(view.phase).toBe('sending_slow');
  });

  test('delivered, and the agent has said nothing yet', () => {
    const view = turnPhase(
      facts({ answering: true, startedAt: T0, lastFrameAt: T0 }),
      T0 + 2_000,
    );
    expect(view.phase).toBe('waiting');
    expect(view.stepsDone).toBe(0);
    expect(view.stepActive).toBe(false);
  });

  test('a step: its text as the agent sent it', () => {
    const view = turnPhase(
      facts({
        answering: true,
        tookTurn: true,
        steps: [{ label: 'Searching the knowledge base', done: false }],
        startedAt: T0,
        lastFrameAt: T0 + 3_000,
      }),
      T0 + 4_000,
    );
    expect(view.phase).toBe('step');
    expect(view.stepLabel).toBe('Searching the knowledge base');
    expect(view.stepsDone).toBe(0);
    expect(view.stepActive).toBe(true);
  });

  test('the next step replaces the one before, and the finished ones are counted', () => {
    const view = turnPhase(
      facts({
        answering: true,
        tookTurn: true,
        steps: [
          { label: 'Searching the knowledge base', done: true },
          { label: 'Reading documents', done: false },
        ],
        startedAt: T0,
        lastFrameAt: T0 + 6_000,
      }),
      T0 + 6_500,
    );
    expect(view.phase).toBe('step');
    expect(view.stepLabel).toBe('Reading documents');
    expect(view.stepsDone).toBe(1);
  });

  test('text is arriving: writing, with the steps still counted', () => {
    const view = turnPhase(
      facts({
        answering: true,
        tookTurn: true,
        streaming: true,
        steps: [
          { label: 'Searching the knowledge base', done: true },
          { label: 'Reading documents', done: true },
        ],
        startedAt: T0,
        lastFrameAt: T0 + 9_000,
      }),
      T0 + 9_200,
    );
    expect(view.phase).toBe('writing');
    expect(view.stepsDone).toBe(2);
    expect(view.stepActive).toBe(false);
  });

  test('a step after the text began: back to the step', () => {
    const view = turnPhase(
      facts({
        answering: true,
        tookTurn: true,
        streaming: false,
        steps: [
          { label: 'Searching the knowledge base', done: true },
          { label: 'Checking the calendar', done: false },
        ],
        startedAt: T0,
        lastFrameAt: T0 + 12_000,
      }),
      T0 + 12_100,
    );
    expect(view.phase).toBe('step');
    expect(view.stepLabel).toBe('Checking the calendar');
  });

  test('over: the receipt carries the steps and the time to the last frame', () => {
    const view = turnPhase(
      facts({
        answering: false,
        tookTurn: true,
        steps: [
          { label: 'Searching the knowledge base', done: true },
          { label: 'Reading documents', done: true },
        ],
        startedAt: T0,
        lastFrameAt: T0 + 14_000,
      }),
      T0 + 60_000,
    );
    expect(view.phase).toBe('done');
    expect(view.stepsDone).toBe(2);
    expect(view.endedAt).toBe(T0 + 14_000);
    // The clock stopped at the end of the turn, not at "now".
    expect(turnSeconds(view, T0 + 60_000)).toBe(14);
  });

  test('a turn the agent never took leaves no receipt', () => {
    const view = turnPhase(
      facts({ answering: false, tookTurn: false, startedAt: T0, lastFrameAt: T0 }),
      T0 + 5_000,
    );
    expect(view.phase).toBe('idle');
  });
});

describe('the clock', () => {
  test('counts from the send and across phases', () => {
    const view = turnPhase(
      facts({ answering: true, tookTurn: true, streaming: true, startedAt: T0, lastFrameAt: T0 + 9_000 }),
      T0 + 9_900,
    );
    expect(turnSeconds(view, T0 + 9_900)).toBe(9);
  });

  test('is zero when no turn is known', () => {
    expect(turnSeconds(turnPhase(facts(), T0), T0 + 5_000)).toBe(0);
  });
});

describe('a turn that goes quiet', () => {
  const open = {
    answering: true,
    tookTurn: true,
    steps: [{ label: 'Running a long report', done: false }],
    startedAt: T0,
    lastFrameAt: T0 + 2_000,
  };

  test('just under the limit it is still the step', () => {
    expect(turnPhase(facts(open), T0 + 2_000 + QUIET_MS - 1).phase).toBe('step');
  });

  test('at the limit it is quiet, with the length of the silence and the step kept', () => {
    const view = turnPhase(facts(open), T0 + 2_000 + QUIET_MS + 4_000);
    expect(view.phase).toBe('quiet');
    expect(view.quietMs).toBe(QUIET_MS + 4_000);
    expect(view.stepLabel).toBe('Running a long report');
  });

  test('a new frame brings the reported phase back', () => {
    const later = T0 + 2_000 + QUIET_MS + 4_000;
    const view = turnPhase(facts({ ...open, lastFrameAt: later }), later + 100);
    expect(view.phase).toBe('step');
  });

  test('writing goes quiet too: a stream cut off mid-text does not keep saying "writing"', () => {
    const view = turnPhase(
      facts({ answering: true, tookTurn: true, streaming: true, startedAt: T0, lastFrameAt: T0 + 1_000 }),
      T0 + 1_000 + QUIET_MS,
    );
    expect(view.phase).toBe('quiet');
  });
});

describe('a turn that stops without an answer', () => {
  test('the message never arrived', () => {
    const view = turnPhase(
      facts({ delivery: 'failed', startedAt: T0, lastFrameAt: T0 }),
      T0 + 31_000,
    );
    expect(view.phase).toBe('not_delivered');
  });

  test('the console gave a silent turn up', () => {
    const view = turnPhase(
      facts({
        errorKey: TURN_UNFINISHED_KEY,
        tookTurn: true,
        startedAt: T0,
        lastFrameAt: T0 + 3_000,
      }),
      T0 + 80_000,
    );
    expect(view.phase).toBe('unfinished');
    expect(view.endedAt).toBe(T0 + 3_000);
  });

  test('another error is not "unfinished"', () => {
    const view = turnPhase(
      facts({ errorKey: 'chat.error_generic', tookTurn: true, startedAt: T0, lastFrameAt: T0 + 3_000 }),
      T0 + 5_000,
    );
    expect(view.phase).toBe('done');
  });
});

describe('a request for a decision', () => {
  const asked = { answering: true, tookTurn: true, pendingRequests: 1, startedAt: T0, lastFrameAt: T0 + 4_000 };

  test('is the viewer\'s move when they may decide', () => {
    expect(turnPhase(facts({ ...asked, canDecide: true }), T0 + 5_000).phase).toBe('needs_you');
  });

  test('is only "waiting for a decision" for a viewer who may not', () => {
    expect(turnPhase(facts({ ...asked, canDecide: false }), T0 + 5_000).phase).toBe('waiting_decision');
  });

  test('comes before writing and steps, and does not go quiet', () => {
    const view = turnPhase(
      facts({ ...asked, canDecide: true, streaming: true }),
      T0 + 4_000 + QUIET_MS * 2,
    );
    expect(view.phase).toBe('needs_you');
  });

  test('is shown after the turn ended as well', () => {
    const view = turnPhase(
      facts({ ...asked, answering: false, canDecide: true }),
      T0 + 90_000,
    );
    expect(view.phase).toBe('needs_you');
  });
});

describe('the connection comes first', () => {
  const open = { answering: true, tookTurn: true, streaming: true, startedAt: T0, lastFrameAt: T0 + 1_000 };

  test('no connection during a turn', () => {
    expect(turnPhase(facts({ ...open, connection: 'offline' }), T0 + 2_000).phase).toBe('no_connection');
  });

  test('the agent is not on the hub during a turn', () => {
    expect(turnPhase(facts({ ...open, agentOnline: false }), T0 + 2_000).phase).toBe('agent_offline');
  });

  test('no connection outranks a request for a decision', () => {
    const view = turnPhase(
      facts({ ...open, connection: 'offline', pendingRequests: 1, canDecide: true }),
      T0 + 2_000,
    );
    expect(view.phase).toBe('no_connection');
  });

  test('with no turn open the connection is not this line\'s business', () => {
    expect(turnPhase(facts({ connection: 'offline' }), T0).phase).toBe('idle');
    expect(turnPhase(facts({ agentOnline: false }), T0).phase).toBe('idle');
  });

  test('a hub that has not spoken yet is not "offline"', () => {
    expect(turnPhase(facts({ ...open, agentOnline: undefined }), T0 + 2_000).phase).toBe('writing');
  });
});

describe('seconds as a clock', () => {
  test('minutes and two-digit seconds', () => {
    expect(turnClock(0)).toBe('0:00');
    expect(turnClock(7)).toBe('0:07');
    expect(turnClock(75)).toBe('1:15');
    expect(turnClock(12 * 60 + 5)).toBe('12:05');
  });

  test('hours when a turn runs that long', () => {
    expect(turnClock(3600 + 2 * 60 + 3)).toBe('1:02:03');
  });

  test('never negative, never fractional', () => {
    expect(turnClock(-4)).toBe('0:00');
    expect(turnClock(9.9)).toBe('0:09');
  });
});
