// Questions between agents on the list and the map (RANCH-3): how long one
// is drawn, what a snapshot and a frame do to the picture, and what the two
// agents are shown as.
import { describe, expect, test } from 'bun:test';
import {
  EXCHANGE_FAILED_MS,
  EXCHANGE_MIN_MS,
  askedBy,
  askerOf,
  exchangeGoneAt,
  exchangeLook,
  exchangesFromSnapshot,
  withExchange,
  withoutGoneExchanges,
  type ExchangeMap,
  type IExchangeWire,
} from './activityFeed';
import { indicatorFor, type IIndicatorInput } from './indicator';
import { taperedCurve } from './orbitLayout';

const T0 = 1_000_000;
const wire = (over: Partial<IExchangeWire> = {}): IExchangeWire => ({
  id: 'd1',
  from: 'front',
  to: 'back',
  status: 'open',
  own: true,
  ...over,
});
const opened = (): ExchangeMap => withExchange({}, wire(), T0);

describe('a frame', () => {
  test('opens a question', () => {
    expect(opened()).toEqual({
      d1: { id: 'd1', from: 'front', to: 'back', own: true, status: 'open', openedAt: T0, closedAt: null },
    });
  });

  test('said twice, a question keeps the moment it opened', () => {
    const once = opened();
    expect(withExchange(once, wire(), T0 + 500)).toBe(once);
  });

  test('says how it ended', () => {
    const closed = withExchange(opened(), wire({ status: 'refused' }), T0 + 4000);
    expect(closed.d1?.status).toBe('refused');
    expect(closed.d1?.closedAt).toBe(T0 + 4000);
  });

  test('the end of a question this browser never saw open is not news', () => {
    expect(withExchange({}, wire({ status: 'answered' }), T0)).toEqual({});
  });
});

describe('how long a question is drawn', () => {
  test('an open one is drawn for as long as it is open', () => {
    const map = opened();
    expect(exchangeLook(map.d1!, T0 + 10 * 60_000)).toBe('open');
    expect(exchangeGoneAt(map.d1!)).toBe(null);
  });

  test('one answered at once stays long enough to be seen', () => {
    const map = withExchange(opened(), wire({ status: 'answered' }), T0 + 100);
    expect(exchangeLook(map.d1!, T0 + EXCHANGE_MIN_MS - 1)).toBe('open');
    expect(exchangeLook(map.d1!, T0 + EXCHANGE_MIN_MS)).toBe(null);
    expect(exchangeGoneAt(map.d1!)).toBe(T0 + EXCHANGE_MIN_MS);
  });

  test('one answered after a while rests at once', () => {
    const map = withExchange(opened(), wire({ status: 'answered' }), T0 + 9000);
    expect(exchangeLook(map.d1!, T0 + 9000)).toBe(null);
  });

  test('a refused or failed one is shown as failed for a few seconds', () => {
    for (const status of ['refused', 'failed']) {
      const map = withExchange(opened(), wire({ status }), T0 + 9000);
      expect(exchangeLook(map.d1!, T0 + 9000)).toBe('failed');
      expect(exchangeLook(map.d1!, T0 + 9000 + EXCHANGE_FAILED_MS - 1)).toBe('failed');
      expect(exchangeLook(map.d1!, T0 + 9000 + EXCHANGE_FAILED_MS)).toBe(null);
    }
  });

  test('one closed with its turn rests without a mark', () => {
    const map = withExchange(opened(), wire({ status: 'closed' }), T0 + 9000);
    expect(exchangeLook(map.d1!, T0 + 9000)).toBe(null);
  });

  test('what has had its time is dropped, the rest is kept', () => {
    let map = opened();
    map = withExchange(map, wire({ id: 'd2' }), T0);
    map = withExchange(map, wire({ status: 'answered' }), T0 + 9000);
    expect(Object.keys(withoutGoneExchanges(map, T0 + 9000))).toEqual(['d2']);
  });
});

describe('a snapshot', () => {
  test('a question it does not list is over', () => {
    expect(exchangesFromSnapshot(opened(), [], T0 + 5000)).toEqual({});
  });

  test('a question it lists keeps the moment it opened here', () => {
    const next = exchangesFromSnapshot(opened(), [wire()], T0 + 5000);
    expect(next.d1?.openedAt).toBe(T0);
  });

  test('a question it brings is open from now', () => {
    const next = exchangesFromSnapshot({}, [wire({ id: 'd9' })], T0 + 5000);
    expect(next.d9?.openedAt).toBe(T0 + 5000);
    expect(next.d9?.closedAt).toBe(null);
  });

  test('one that just failed here keeps its time on screen', () => {
    const failed = withExchange(opened(), wire({ status: 'failed' }), T0 + 100);
    const next = exchangesFromSnapshot(failed, [], T0 + 200);
    expect(exchangeLook(next.d1!, T0 + 200)).toBe('failed');
  });
});

describe('who is asking and who is answering', () => {
  test('the asking agent, in the viewer own conversation', () => {
    const map = opened();
    expect(askedBy(map, 'front', T0)?.look).toBe('open');
    expect(askedBy(map, 'back', T0)).toBe(null);
  });

  test('a question of somebody else conversation does not make the agent asking', () => {
    const map = withExchange({}, wire({ own: false }), T0);
    expect(askedBy(map, 'front', T0)).toBe(null);
    // The asked agent is answering all the same: that is the fact a manager sees.
    expect(askerOf(map, 'back', T0)).toBe('front');
  });

  test('the asked agent is answering while the question is open, and not after it failed', () => {
    const map = opened();
    expect(askerOf(map, 'back', T0)).toBe('front');
    const failed = withExchange(map, wire({ status: 'failed' }), T0 + 5000);
    expect(askerOf(failed, 'back', T0 + 5000)).toBe(null);
    expect(askedBy(failed, 'front', T0 + 5000)?.look).toBe('failed');
  });

  test('an asked agent the viewer may not know is nobody', () => {
    const map = withExchange({}, wire({ to: null }), T0);
    expect(askedBy(map, 'front', T0)?.exchange.to).toBe(null);
    expect(askerOf(map, 'back', T0)).toBe(null);
  });
});

describe('what the two agents are shown as', () => {
  const input = (over: Partial<IIndicatorInput> = {}): IIndicatorInput => ({
    lifecycle: 'running',
    local: null,
    feed: null,
    answering: null,
    ...over,
  });
  const back = { agentId: 'back', name: 'Back Office' };

  test('a working agent with a question open is asking, by name', () => {
    const shown = indicatorFor(
      input({ feed: { kind: 'analysing', since: T0 }, asking: back }),
    );
    expect(shown?.kind).toBe('asking');
    expect(shown?.labelKey).toBe('turn.asking');
    expect(shown?.labelParams).toEqual({ name: 'Back Office' });
    expect(shown?.since).toBe(T0);
  });

  test('in the open conversation too, with the conversation own clock and step marks', () => {
    const shown = indicatorFor(
      input({ local: { phase: 'step', since: T0 + 7 }, asking: back }),
    );
    expect(shown?.kind).toBe('asking');
    expect(shown?.since).toBe(T0 + 7);
    expect(shown?.source).toBe('local');
  });

  test('a peer the viewer may not know is not named', () => {
    const shown = indicatorFor(
      input({ feed: { kind: 'asking', since: T0 }, asking: { agentId: null, name: null } }),
    );
    expect(shown?.labelKey).toBe('turn.asking_unnamed');
    expect(shown?.labelParams).toEqual({});
  });

  test('a question that was just open is shown even before the feed says the agent works', () => {
    expect(indicatorFor(input({ asking: back }))?.kind).toBe('asking');
  });

  test('a refused question says in words that the other agent did not answer', () => {
    const shown = indicatorFor(
      input({ feed: { kind: 'analysing', since: T0 }, askFailed: back }),
    );
    expect(shown?.kind).toBe('ask_failed');
    expect(shown?.labelKey).toBe('turn.ask_failed');
    expect(shown?.tone).toBe('bad');
    expect(shown?.moves).toBe(false);
  });

  test('it never hides what the person has to act on', () => {
    for (const kind of ['needs_you', 'unfinished', 'new_reply']) {
      expect(indicatorFor(input({ feed: { kind, since: T0 }, asking: back }))?.kind).toBe(kind);
    }
  });

  test('an agent that is not running shows nothing of it', () => {
    expect(indicatorFor(input({ lifecycle: 'stopped', asking: back }))).toBe(null);
  });

  test('the asked agent is answering, below any state of the viewer own conversation with it', () => {
    const front = { agentId: 'front', name: 'Front Desk' };
    expect(indicatorFor(input({ answering: front }))?.kind).toBe('answering');
    expect(
      indicatorFor(input({ answering: front, feed: { kind: 'writing', since: T0 } }))?.kind,
    ).toBe('writing');
  });
});

describe('the shape of a question on the map', () => {
  const points = (d: string) =>
    d
      .replace('M ', '')
      .replace(' Z', '')
      .split(' L ')
      .map((pair) => pair.split(' ').map(Number) as [number, number]);

  test('is thin where it starts and wide where it ends', () => {
    const d = taperedCurve({ x: 0, y: 0 }, { x: 50, y: 0 }, { x: 100, y: 0 }, 1, 5, 10);
    const all = points(d);
    // Eleven points up one side, eleven back down the other.
    expect(all.length).toBe(22);
    const width = (i: number) =>
      Math.round(Math.abs(all[i]![1] - all[all.length - 1 - i]![1]) * 10) / 10;
    expect(width(0)).toBe(1);
    expect(width(10)).toBe(5);
    expect(width(5) > width(0)).toBe(true);
    expect(width(5) < width(10)).toBe(true);
  });

  test('is a closed path with no broken number in it, even for two nodes in one place', () => {
    const d = taperedCurve({ x: 5, y: 5 }, { x: 5, y: 5 }, { x: 5, y: 5 }, 1, 5);
    expect(d.startsWith('M ')).toBe(true);
    expect(d.endsWith(' Z')).toBe(true);
    expect(d.includes('NaN')).toBe(false);
  });
});
