import { describe, expect, test } from 'bun:test';
import { unref, type Ref } from 'vue';
import type { AgentChannelService } from '../domain/agentChannel.service';
import type {
  AnswerRule,
  IAgentAnswers,
  IAgentChannel,
  IAgentChannelInput,
  IAgentChannelState,
} from '../domain/agentChannel.types';
import { agentChannelStoreSetup } from './agentChannel';

// The store's setup function is exercised directly, with a hand-made service:
// no Nuxt app, no Pinia instance.

const TOKEN = '123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

const BOT: IAgentChannel = {
  type: 'telegram',
  config: { botTokenSet: true, botName: 'docs_helper_bot', adminIds: '111,222' },
};

const ANSWERS: IAgentAnswers = {
  rule: 'let_in',
  alsoDecides: { shareLink: false, embed: false },
};

const STATE: IAgentChannelState = {
  channels: [{ type: 'telegram', state: 'connected', botName: 'docs_helper_bot' }],
  adminIds: '111,222',
  answers: ANSWERS,
};

function fake(over: Partial<AgentChannelService> = {}) {
  const sent: IAgentChannelInput[][] = [];
  const restarts: string[] = [];
  const service = {
    fetchForAgent: async (agentId: string) => (agentId === 'docs-helper' ? [structuredClone(BOT)] : []),
    fetchState: async () => structuredClone(STATE),
    setForAgent: async (_agentId: string, channels: IAgentChannelInput[]) => {
      sent.push(channels);
      return channels.map(() => structuredClone(BOT));
    },
    setAnswers: async (_agentId: string, rule: AnswerRule) => ({ ...ANSWERS, chosen: rule }),
    ...over,
  } as unknown as AgentChannelService;
  const store = agentChannelStoreSetup(
    () => service,
    (agentId) => restarts.push(agentId),
  );
  return { store, sent, restarts };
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

describe('the list and the state (RANCH-126)', () => {
  test('are kept by agent', async () => {
    const { store } = fake();
    await store.fetchForAgent('docs-helper');
    await store.fetchForAgent('bakery');
    await store.fetchState('docs-helper');

    expect(store.channelsByAgent.value['docs-helper']).toEqual([BOT]);
    expect(store.channelsByAgent.value['bakery']).toEqual([]);
    expect(store.stateByAgent.value['docs-helper']).toEqual(STATE);
    expect(store.stateByAgent.value['bakery']).toBe(undefined);
  });

  test('a list that was not read is not an empty one', () => {
    const { store } = fake();
    expect(store.channelsByAgent.value['docs-helper']).toBe(undefined);
  });

  test('a read that answers after a later one is dropped', async () => {
    let release: (state: IAgentChannelState) => void = () => {};
    const slow = new Promise<IAgentChannelState>((resolve) => (release = resolve));
    const answers = [slow, Promise.resolve(STATE)];
    const { store } = fake({ fetchState: () => answers.shift()! });

    const first = store.fetchState('docs-helper');
    await store.fetchState('docs-helper');
    release({ ...STATE, channels: [{ type: 'telegram', state: 'refused' }] });
    await first;

    expect(store.stateByAgent.value['docs-helper']).toEqual(STATE);
  });

  test('a read on its way holds no earlier answer, and one that fails leaves none', async () => {
    let fail: (reason: Error) => void = () => {};
    const failing = new Promise<IAgentChannelState>((_resolve, reject) => (fail = reject));
    const answers = [Promise.resolve(STATE), failing];
    const { store } = fake({ fetchState: () => answers.shift()! });
    await store.fetchState('docs-helper');

    // A form made now would take ids somebody may have removed since.
    const second = store.fetchState('docs-helper');
    expect(store.stateByAgent.value['docs-helper']).toBe(undefined);

    fail(new Error('Request failed'));
    expect(await failure(second)).toBe('Request failed');
    expect(store.stateByAgent.value['docs-helper']).toBe(undefined);
  });
});

describe('a save (RANCH-126)', () => {
  test('keeps the list the API answered and asks for a restart', async () => {
    const { store, sent, restarts } = fake();
    await store.fetchForAgent('bakery');

    await store.save('bakery', { type: 'telegram', config: { botToken: TOKEN } });

    expect(sent).toEqual([[{ type: 'telegram', config: { botToken: TOKEN } }]]);
    expect(store.channelsByAgent.value['bakery']).toEqual([BOT]);
    expect(restarts).toEqual(['bakery']);
  });

  test('drops the state read before it: that was about what is no longer stored', async () => {
    const { store } = fake();
    await store.fetchForAgent('docs-helper');
    await store.fetchState('docs-helper');

    await store.save('docs-helper', { type: 'telegram', config: { botToken: TOKEN } });

    expect(store.stateByAgent.value['docs-helper']).toBe(undefined);
  });

  test('never keeps the token', async () => {
    const { store } = fake();
    await store.fetchForAgent('bakery');
    await store.save('bakery', { type: 'telegram', config: { botToken: TOKEN } });

    expect(held(store).includes(TOKEN)).toBe(false);
    expect(held(store).includes('botToken"')).toBe(false);
  });

  test('refused, leaves the store as it was', async () => {
    const { store, restarts } = fake({
      setForAgent: async () => {
        throw new Error('Telegram does not accept this token.');
      },
    });
    await store.fetchForAgent('docs-helper');
    await store.fetchState('docs-helper');
    const before = held(store);

    const said = await failure(
      store.save('docs-helper', { type: 'telegram', config: { botToken: TOKEN } }),
    );

    expect(said).toBe('Telegram does not accept this token.');
    expect(held(store)).toBe(before);
    expect(restarts).toEqual([]);
  });
});

describe('a disconnect (RANCH-126)', () => {
  test('sends the set without that messenger and keeps what the API answered', async () => {
    const { store, sent, restarts } = fake();
    await store.fetchForAgent('docs-helper');
    await store.fetchState('docs-helper');

    await store.disconnect('docs-helper', 'telegram');

    expect(sent).toEqual([[]]);
    expect(store.channelsByAgent.value['docs-helper']).toEqual([]);
    expect(store.stateByAgent.value['docs-helper']).toBe(undefined);
    expect(restarts).toEqual(['docs-helper']);
  });

  test('refused, leaves the bot in the list', async () => {
    const { store, restarts } = fake({
      setForAgent: async () => {
        throw new Error('Save failed');
      },
    });
    await store.fetchForAgent('docs-helper');

    expect(await failure(store.disconnect('docs-helper', 'telegram'))).toBe('Save failed');
    expect(store.channelsByAgent.value['docs-helper']).toEqual([BOT]);
    expect(restarts).toEqual([]);
  });
});

describe('who the agent answers (RANCH-126)', () => {
  test('setAnswers patches chosen into the state and asks for a restart', async () => {
    const { store, restarts } = fake();
    await store.fetchState('docs-helper');

    await store.setAnswers('docs-helper', 'everyone');

    expect(store.stateByAgent.value['docs-helper']?.answers).toEqual({ ...ANSWERS, chosen: 'everyone' });
    // The rest of the state is what the read answered.
    expect(store.stateByAgent.value['docs-helper']?.channels).toEqual(STATE.channels);
    expect(restarts).toEqual(['docs-helper']);
  });

  test('refused, the rule stays as it was read', async () => {
    const { store, restarts } = fake({
      setAnswers: async () => {
        throw new Error('Forbidden');
      },
    });
    await store.fetchState('docs-helper');

    expect(await failure(store.setAnswers('docs-helper', 'everyone'))).toBe('Forbidden');
    expect(store.stateByAgent.value['docs-helper']?.answers).toEqual(ANSWERS);
    expect(restarts).toEqual([]);
  });
});
