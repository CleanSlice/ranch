import { describe, expect, test } from 'bun:test';
import { AgentChannelMapper } from './agentChannel.mapper';

const mapper = new AgentChannelMapper();
// The real shape, made of filler.
const TOKEN = '123456789:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

// RANCH-126, User Story 5.11: an operator signed in to this console gets the
// same answers an operator gets anywhere, admin chat ids included. This
// console keeps none of them and sends none.
describe('admin chat ids stay out of the user console', () => {
  test('the list keeps none of the ids an answer carries', () => {
    const list = mapper.toList([
      {
        type: 'telegram',
        config: { botTokenSet: true, botName: 'docs_helper_bot', adminIds: '123456789' },
      },
    ]);

    expect(list).toEqual([
      { type: 'telegram', config: { botTokenSet: true, botName: 'docs_helper_bot' } },
    ]);
    expect(JSON.stringify(list).includes('123456789')).toBe(false);
  });

  test('neither does the state', () => {
    const state = mapper.toState({
      channels: [{ type: 'telegram', state: 'connected', botName: 'docs_helper_bot' }],
      adminIds: '123456789',
      answers: { rule: 'let_in', alsoDecides: { shareLink: false, embed: false } },
    });

    expect(JSON.stringify(state).includes('123456789')).toBe(false);
  });

  test('a save sends the token and nothing about ids, so the stored ones are kept', () => {
    expect(
      mapper.toDtoList([{ type: 'telegram', config: { botToken: ` ${TOKEN} ` } }]),
    ).toEqual([{ type: 'telegram', config: { botToken: TOKEN } }]);
  });

  test('an empty token is sent as none: the stored one is kept', () => {
    expect(mapper.toDtoList([{ type: 'telegram', config: {} }])).toEqual([
      { type: 'telegram', config: {} },
    ]);
    expect(mapper.toDtoList([{ type: 'telegram', config: { botToken: '  ' } }])).toEqual([
      { type: 'telegram', config: {} },
    ]);
  });
});

describe('the state read', () => {
  test('a state word this console does not know reads as unchecked', () => {
    const state = mapper.toState({
      channels: [{ type: 'telegram', state: 'paused' }],
      answers: { rule: 'let_in' },
    });
    expect(state.channels).toEqual([
      { type: 'telegram', state: 'unchecked', botName: undefined },
    ]);
  });

  test('a rule that is neither of the two reads other, with the runtime’s name', () => {
    expect(mapper.toState({ channels: [], answers: { rule: 'other', runtimeName: 'pairing' } }).answers).toEqual({
      rule: 'other',
      runtimeName: 'pairing',
      chosen: undefined,
    });
    expect(mapper.toState({ channels: [] }).answers.rule).toBe('other');
  });

  test('an operator’s choice that waits is read', () => {
    expect(
      mapper.toState({ channels: [], answers: { rule: 'let_in', chosen: 'everyone' } }).answers.chosen,
    ).toBe('everyone');
  });
});
