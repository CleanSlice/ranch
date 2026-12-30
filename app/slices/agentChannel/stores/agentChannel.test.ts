import { describe, expect, test } from 'bun:test';
import { unref, type Ref } from 'vue';
import type { AgentChannelService } from '../domain/agentChannel.service';
import type {
  IAgentChannel,
  IAgentChannelInput,
  IAgentChannelState,
} from '../domain/agentChannel.types';
import { agentChannelStoreSetup } from './agentChannel';

// The store's setup function is exercised directly, with a hand-made service:
// no Nuxt app, no Pinia instance.

const AGENT = 'agent-bakery';
// The real shape, made of filler.
const TOKEN = '123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

const BOT: IAgentChannel = {
  type: 'telegram',
  config: { botTokenSet: true, botName: 'docs_helper_bot' },
};
const STATE: IAgentChannelState = {
  channels: [{ type: 'telegram', state: 'connected', botName: 'docs_helper_bot' }],
  answers: { rule: 'let_in' },
};

function fake(over: Partial<AgentChannelService> = {}) {
  const sent: IAgentChannelInput[][] = [];
  const service = {
    fetchForAgent: async () => [] as IAgentChannel[],
    setForAgent: async (_id: string, channels: IAgentChannelInput[]) => {
      sent.push(channels);
      return channels.length ? [BOT] : [];
    },
    fetchState: async () => structuredClone(STATE),
    ...over,
  } as unknown as AgentChannelService;
  return { store: agentChannelStoreSetup(() => service), sent };
}

/** Everything the store holds, as text: what a token must never be found in. */
function held(store: ReturnType<typeof fake>['store']): string {
  return JSON.stringify(
    Object.values(store).map((value) =>
      typeof value === 'function' ? null : unref(value as Ref<unknown>),
    ),
  );
}

/** The message a promise is rejected with, or null when it is not. */
async function failure(pending: Promise<unknown>): Promise<string | null> {
  try {
    await pending;
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}

describe('save', () => {
  test('hands the token to the API and keeps the list it answers, without it', async () => {
    const { store, sent } = fake();

    await store.save(AGENT, { type: 'telegram', config: { botToken: TOKEN } });

    expect(sent).toEqual([[{ type: 'telegram', config: { botToken: TOKEN } }]]);
    expect(store.channelsByAgent.value[AGENT]).toEqual([BOT]);
    expect(held(store).includes(TOKEN)).toBe(false);
  });

  test('a refused save leaves the list and the state as they were', async () => {
    const { store } = fake({
      fetchForAgent: async () => [BOT],
      setForAgent: async () => {
        throw new Error('Telegram does not accept this bot token.');
      },
    });
    await store.fetch(AGENT);
    await store.fetchState(AGENT);

    expect(
      await failure(store.save(AGENT, { type: 'telegram', config: { botToken: TOKEN } })),
    ).toBe('Telegram does not accept this bot token.');
    expect(store.channelsByAgent.value[AGENT]).toEqual([BOT]);
    expect(store.stateByAgent.value[AGENT]).toEqual(STATE);
  });

  test('a save that was taken drops the state read before it', async () => {
    const { store } = fake();
    await store.fetchState(AGENT);

    await store.save(AGENT, { type: 'telegram', config: { botToken: TOKEN } });

    expect(store.stateByAgent.value[AGENT]).toBe(undefined);
  });
});

describe('disconnect', () => {
  test('sends the set without that messenger', async () => {
    const { store, sent } = fake({ fetchForAgent: async () => [BOT] });

    await store.disconnect(AGENT, 'telegram');

    expect(sent).toEqual([[]]);
    expect(store.channelsByAgent.value[AGENT]).toEqual([]);
  });
});

describe('the state read', () => {
  test('an agent that was not read has no entry, which is not an empty list', () => {
    const { store } = fake();
    expect(store.channelsByAgent.value[AGENT]).toBe(undefined);
    expect(store.stateByAgent.value[AGENT]).toBe(undefined);
  });

  test('a read that fails leaves no older answer behind', async () => {
    let fail = false;
    const { store } = fake({
      fetchState: async () => {
        if (fail) throw new Error('offline');
        return structuredClone(STATE);
      },
    });
    await store.fetchState(AGENT);
    fail = true;

    expect(await failure(store.fetchState(AGENT))).toBe('offline');
    expect(store.stateByAgent.value[AGENT]).toBe(undefined);
  });
});

/** A service call that answers when it is let go, with what it is told to. */
function held2<T>() {
  const waiting: Array<(value: T) => void> = [];
  return {
    call: () => new Promise<T>((resolve) => waiting.push(resolve)),
    answer: (index: number, value: T) => waiting[index](value),
  };
}

describe('an answer that is late', () => {
  const WAITING: IAgentChannelState = {
    channels: [{ type: 'telegram', state: 'waiting' }],
    answers: { rule: 'let_in' },
  };

  test('a state read that answers after a later one is dropped', async () => {
    const state = held2<IAgentChannelState>();
    const { store } = fake({ fetchState: state.call });

    const first = store.fetchState(AGENT);
    const second = store.fetchState(AGENT);
    state.answer(1, STATE);
    await second;
    state.answer(0, WAITING);
    await first;

    expect(store.stateByAgent.value[AGENT]).toEqual(STATE);
  });

  test('a state read that answers after a save is dropped: it is about the set before it', async () => {
    const state = held2<IAgentChannelState>();
    const { store } = fake({ fetchState: state.call });

    const read = store.fetchState(AGENT);
    await store.save(AGENT, { type: 'telegram', config: { botToken: TOKEN } });
    state.answer(0, STATE);
    await read;

    expect(store.stateByAgent.value[AGENT]).toBe(undefined);
  });

  test('a list read that started before a save does not put the list from before it back', async () => {
    const list = held2<IAgentChannel[]>();
    const { store } = fake({ fetchForAgent: list.call });
    // The save needs the list first: it gets one, empty.
    const saved = store.save(AGENT, { type: 'telegram', config: { botToken: TOKEN } });
    const slow = store.fetch(AGENT);
    list.answer(0, []);
    await saved;
    expect(store.channelsByAgent.value[AGENT]).toEqual([BOT]);

    list.answer(1, []);
    await slow;

    expect(store.channelsByAgent.value[AGENT]).toEqual([BOT]);
  });

  test('a state answer that was on its way when the account changed is not kept', async () => {
    const state = held2<IAgentChannelState>();
    const { store } = fake({ fetchState: state.call });

    const read = store.fetchState(AGENT);
    store.resetForAccount();
    state.answer(0, STATE);
    await read;

    expect(store.stateByAgent.value).toEqual({});
  });
});

describe('another account', () => {
  test('is shown nothing of the previous one, an answer on its way included', async () => {
    let answer!: () => void;
    const gate = new Promise<void>((resolve) => (answer = resolve));
    const { store } = fake({
      fetchForAgent: async () => {
        await gate;
        return [BOT];
      },
    });
    await store.fetchState(AGENT);

    const pending = store.fetch(AGENT);
    store.resetForAccount();
    answer();
    await pending;

    expect(store.channelsByAgent.value).toEqual({});
    expect(store.stateByAgent.value).toEqual({});
  });
});
