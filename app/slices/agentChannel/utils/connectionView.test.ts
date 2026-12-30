import { describe, expect, test } from 'bun:test';
import type { IAgentChannel, IChannelState } from '../domain/agentChannel.types';
import messages from '../i18n/locales/en.json';
import { connectionOffers, connectionView } from './connectionView';

// The keys are built in script, where `i18n:check` does not look.
const defined = (key: string | null) =>
  key !== null && key.slice('channel.'.length) in messages.channel;

const channel: IAgentChannel = {
  type: 'telegram',
  config: { botTokenSet: true, botName: 'docs_helper_bot' },
};
const entry = (state: IChannelState['state'], botName?: string): IChannelState => ({
  type: 'telegram',
  state,
  botName,
});

describe('what a row says about its state (RANCH-126)', () => {
  test('each state the server sends has its words', () => {
    for (const state of ['connected', 'waiting', 'stopped', 'refused', 'unchecked'] as const) {
      const view = connectionView({ channel, entry: entry(state), status: 'success' });
      expect(view.state).toBe(state);
      expect(view.wordsKey).toBe(`channel.state_${state}`);
      expect(defined(view.wordsKey)).toBe(true);
    }
  });

  test('only a stopped agent has a line under the words', () => {
    const stopped = connectionView({ channel, entry: entry('stopped'), status: 'success' });
    expect(stopped.hintKey).toBe('channel.state_stopped_hint');
    expect(defined(stopped.hintKey)).toBe(true);
    expect(connectionView({ channel, entry: entry('connected'), status: 'success' }).hintKey).toBe(
      null,
    );
  });

  test('until the read answers it says Checking, over what an earlier read was told', () => {
    const view = connectionView({ channel, entry: entry('connected'), status: 'pending' });
    expect(view.state).toBe('checking');
    expect(view.wordsKey).toBe('channel.state_checking');
    expect(defined(view.wordsKey)).toBe(true);
  });

  test('a read that failed, or that names no state, could not check', () => {
    expect(connectionView({ channel, entry: entry('connected'), status: 'error' }).state).toBe(
      'unchecked',
    );
    expect(connectionView({ channel, entry: undefined, status: 'success' }).state).toBe(
      'unchecked',
    );
  });

  test('the handle is the one the provider gives now, else the stored one', () => {
    expect(
      connectionView({ channel, entry: entry('connected', 'bakery_bot'), status: 'success' }).handle,
    ).toBe('bakery_bot');
    expect(connectionView({ channel, entry: entry('unchecked'), status: 'success' }).handle).toBe(
      'docs_helper_bot',
    );
    expect(connectionView({ channel: null, entry: entry('waiting'), status: 'success' }).handle).toBe(
      null,
    );
  });
});

describe('what a row offers (RANCH-126, User Story 5)', () => {
  const offers = (over: Partial<Parameters<typeof connectionOffers>[0]>) =>
    connectionOffers({
      connected: true,
      state: 'connected',
      canConnect: true,
      starting: false,
      ...over,
    });

  test('a messenger that is not connected is connected', () => {
    expect(offers({ connected: false, state: null })).toEqual(['connect']);
  });

  test('a connected one is edited and disconnected', () => {
    expect(offers({})).toEqual(['edit', 'disconnect']);
  });

  test('an agent that has a bot and whose runtime does not name messenger_access: Disconnect only', () => {
    expect(offers({ canConnect: false })).toEqual(['disconnect']);
    expect(offers({ canConnect: false, state: 'refused' })).toEqual(['disconnect']);
    // A bot given through the assistant waits for a restart: still Disconnect only.
    expect(offers({ canConnect: false, state: 'waiting' })).toEqual(['disconnect']);
  });

  test('and once that bot is disconnected, connecting is not offered', () => {
    expect(offers({ connected: false, state: null, canConnect: false })).toEqual([]);
  });

  test('a change that waits is restarted from the row, unless the agent is already starting', () => {
    expect(offers({ state: 'waiting' })).toEqual(['edit', 'restart', 'disconnect']);
    expect(offers({ state: 'waiting', starting: true })).toEqual(['edit', 'disconnect']);
    // A bot that was disconnected and whose removal the agent has not taken.
    expect(offers({ connected: false, state: 'waiting' })).toEqual(['connect', 'restart']);
  });

  test('a state that could not be checked is checked again', () => {
    expect(offers({ state: 'unchecked' })).toEqual(['edit', 'recheck', 'disconnect']);
  });

  test('nothing but the plain actions while the state is being read', () => {
    expect(offers({ state: 'checking' })).toEqual(['edit', 'disconnect']);
  });
});
