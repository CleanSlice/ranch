import { describe, expect, test } from 'bun:test';
import { alertFor, type IAlertInput, type IAlertMessage, type IAlertProposal } from './alert';
import { TURN_UNFINISHED_KEY } from './turnPhase';

const T0 = 1_000_000;

const proposal = (id: string, status = 'pending'): IAlertProposal => ({
  id,
  agentId: 'agent-a',
  agentName: 'Front Desk',
  kind: 'single',
  path: 'notes.md',
  status,
});

const mine = (id: string, delivery: string | null = 'delivered', failureCode: string | null = null): IAlertMessage => ({
  id,
  role: 'user',
  delivery,
  failureCode,
});
const theirs = (id: string, held: IAlertProposal | null = null): IAlertMessage => ({
  id,
  role: 'agent',
  proposal: held,
});

function input(over: Partial<IAlertInput> = {}): IAlertInput {
  return {
    messages: [],
    errorKey: null,
    canDecide: () => false,
    lastFrameAt: null,
    now: T0,
    ...over,
  };
}

describe('nothing to act on', () => {
  test('an empty conversation', () => {
    expect(alertFor(input())).toBe(null);
  });

  test('a conversation where everything was delivered and answered', () => {
    expect(
      alertFor(input({ messages: [mine('m1'), theirs('a1'), mine('m2'), theirs('a2')] })),
    ).toBe(null);
  });

  test('a request that was already answered', () => {
    expect(
      alertFor(input({ messages: [mine('m1'), theirs('a1', proposal('p1', 'applied'))] })),
    ).toBe(null);
    expect(
      alertFor(input({ messages: [mine('m1'), theirs('a1', proposal('p1', 'skipped'))] })),
    ).toBe(null);
  });

  test('a message still on its way is not lost', () => {
    expect(alertFor(input({ messages: [mine('m1', 'sending')] }))).toBe(null);
    expect(alertFor(input({ messages: [mine('m1', 'slow')] }))).toBe(null);
  });
});

describe('a request for a decision', () => {
  test('is shown with its actions to a viewer who may decide', () => {
    const alert = alertFor(
      input({ messages: [mine('m1'), theirs('a1', proposal('p1'))], canDecide: () => true }),
    );
    expect(alert?.kind).toBe('request');
    if (alert?.kind !== 'request') return;
    expect(alert.proposal.id).toBe('p1');
    expect(alert.canDecide).toBe(true);
    expect(alert.more).toBe(0);
  });

  test('is shown without them to a viewer who may not', () => {
    const alert = alertFor(input({ messages: [theirs('a1', proposal('p1'))], canDecide: () => false }));
    expect(alert?.kind).toBe('request');
    if (alert?.kind !== 'request') return;
    expect(alert.canDecide).toBe(false);
  });

  test('the oldest comes first, with the count of the rest', () => {
    const alert = alertFor(
      input({
        messages: [
          theirs('a1', proposal('p1')),
          theirs('a2', proposal('p2', 'applied')),
          theirs('a3', proposal('p3')),
          theirs('a4', proposal('p4')),
        ],
        canDecide: () => true,
      }),
    );
    if (alert?.kind !== 'request') throw new Error('expected a request');
    expect(alert.proposal.id).toBe('p1');
    expect(alert.more).toBe(2);
  });

  test('comes before a lost message and before an unfinished turn', () => {
    const alert = alertFor(
      input({
        messages: [theirs('a1', proposal('p1')), mine('m2', 'failed', 'TIMEOUT')],
        errorKey: TURN_UNFINISHED_KEY,
        canDecide: () => true,
      }),
    );
    expect(alert?.kind).toBe('request');
  });
});

describe('a message that never arrived', () => {
  test('is the person\'s newest one, with the reason the hub gave', () => {
    const alert = alertFor(
      input({ messages: [mine('m1'), theirs('a1'), mine('m2', 'failed', 'AGENT_OFFLINE')] }),
    );
    expect(alert).toEqual({ kind: 'not_delivered', messageId: 'm2', failureCode: 'AGENT_OFFLINE' });
  });

  test('an older failed message is history once a newer one went through', () => {
    expect(
      alertFor(input({ messages: [mine('m1', 'failed', 'TIMEOUT'), mine('m2', 'delivered')] })),
    ).toBe(null);
  });

  test('comes before an unfinished turn', () => {
    const alert = alertFor(
      input({ messages: [mine('m1', 'failed', 'TIMEOUT')], errorKey: TURN_UNFINISHED_KEY }),
    );
    expect(alert?.kind).toBe('not_delivered');
  });
});

describe('a turn the console gave up on', () => {
  test('says for how long the agent has been silent', () => {
    const alert = alertFor(
      input({
        messages: [mine('m1')],
        errorKey: TURN_UNFINISHED_KEY,
        lastFrameAt: T0 - 76_400,
      }),
    );
    expect(alert).toEqual({ kind: 'unfinished', silentSeconds: 76 });
  });

  test('with no frame on record the silence is not invented', () => {
    const alert = alertFor(input({ messages: [mine('m1')], errorKey: TURN_UNFINISHED_KEY }));
    expect(alert).toEqual({ kind: 'unfinished', silentSeconds: 0 });
  });

  test('another error is the feed\'s to show, not this block\'s', () => {
    expect(alertFor(input({ messages: [mine('m1')], errorKey: 'chat.error_generic' }))).toBe(null);
  });
});
