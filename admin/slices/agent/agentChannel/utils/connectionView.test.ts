import { describe, expect, test } from 'bun:test';
import type { IAgentChannel, IChannelState } from '../domain/agentChannel.types';
import { botHandle, connectionAction, connectionView } from './connectionView';

const CHANNEL: IAgentChannel = {
  type: 'telegram',
  config: { botTokenSet: true, botName: 'docs_helper_bot' },
};

const entry = (state: IChannelState['state'], botName?: string): IChannelState => ({
  type: 'telegram',
  state,
  botName,
});

/** What the row says for a connected bot, the read having answered `sent`. */
const said = (sent: IChannelState | undefined, status: 'idle' | 'pending' | 'success' | 'error' = 'success') => {
  const { state, words, hint, action } = connectionView({
    channel: CHANNEL,
    entry: sent,
    status,
    name: 'Telegram',
  });
  return { state, words, hint, action };
};

describe('what a connection’s row says (RANCH-126)', () => {
  test('each state the server sends has its words and its action', () => {
    expect(said(entry('connected'))).toEqual({
      state: 'connected',
      words: 'Connected',
      hint: null,
      action: null,
    });
    expect(said(entry('waiting'))).toEqual({
      state: 'waiting',
      words: 'Waiting for a restart',
      hint: null,
      action: 'restart',
    });
    expect(said(entry('stopped'))).toEqual({
      state: 'stopped',
      words: 'The agent is stopped',
      hint: 'It will work once the agent is started',
      action: null,
    });
    expect(said(entry('refused'))).toEqual({
      state: 'refused',
      words: 'Telegram refuses this token',
      hint: null,
      action: 'edit',
    });
    expect(said(entry('unchecked'))).toEqual({
      state: 'unchecked',
      words: 'Could not check',
      hint: null,
      action: 'recheck',
    });
  });

  test('until the read answers the row says Checking, whatever the list holds', () => {
    const checking = { state: 'checking', words: 'Checking', hint: null, action: null };
    expect(said(undefined, 'idle')).toEqual(checking);
    expect(said(undefined, 'pending')).toEqual(checking);
  });

  test('a read on its way says Checking over what an earlier read was told', () => {
    expect(said(entry('connected'), 'pending').state).toBe('checking');
    expect(said(entry('waiting'), 'idle').state).toBe('checking');
  });

  test('a read that failed, or that names no state for the bot, could not check: never Connected', () => {
    expect(said(undefined, 'error').state).toBe('unchecked');
    expect(said(entry('connected'), 'error').state).toBe('unchecked');
    expect(said(undefined, 'success').state).toBe('unchecked');
    expect(said(undefined, 'error').action).toBe('recheck');
  });

  test('the row offers the restart only while the page’s banner is not up', () => {
    const waiting = connectionView({ channel: CHANNEL, entry: entry('waiting'), status: 'success', name: 'Telegram' });
    expect(connectionAction(waiting, true)).toBe('restart');
    expect(connectionAction(waiting, false)).toBe(null);
  });

  test('the banner hides no other action', () => {
    const unchecked = connectionView({ channel: CHANNEL, entry: entry('unchecked'), status: 'success', name: 'Telegram' });
    const refused = connectionView({ channel: CHANNEL, entry: entry('refused'), status: 'success', name: 'Telegram' });
    expect(connectionAction(unchecked, false)).toBe('recheck');
    expect(connectionAction(refused, false)).toBe('edit');
  });
});

describe('the bot’s handle (RANCH-126)', () => {
  test('is the username Telegram gives now', () => {
    expect(botHandle(CHANNEL, entry('connected', 'docs_helper_2_bot'))).toBe('docs_helper_2_bot');
  });

  test('else the one stored at the last save', () => {
    expect(botHandle(CHANNEL, entry('unchecked'))).toBe('docs_helper_bot');
    expect(botHandle(CHANNEL, undefined)).toBe('docs_helper_bot');
  });

  test('a disconnected bot has none', () => {
    expect(botHandle(null, entry('waiting'))).toBe(null);
  });

  test('the row carries it', () => {
    expect(
      connectionView({ channel: CHANNEL, entry: entry('connected', 'docs_helper_2_bot'), status: 'success', name: 'Telegram' }).handle,
    ).toBe('docs_helper_2_bot');
  });
});
