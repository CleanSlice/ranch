import { describe, expect, test } from 'bun:test';
import { SAY_KEYS, TITLE_KEYS, moreUrgent, turnEvent } from './turnEvents';

describe('the four moments', () => {
  test('the agent started', () => {
    expect(turnEvent(null, 'sending')).toBe('started');
    expect(turnEvent(null, 'waiting')).toBe('started');
    expect(turnEvent('done', 'sending')).toBe('started');
    expect(turnEvent('new_reply', 'analysing')).toBe('started');
  });

  test('the agent replied', () => {
    expect(turnEvent('writing', 'done')).toBe('replied');
    expect(turnEvent('analysing', 'done')).toBe('replied');
    expect(turnEvent('writing', 'new_reply')).toBe('replied');
    expect(turnEvent(null, 'new_reply')).toBe('replied');
  });

  test('the agent waits for the person', () => {
    expect(turnEvent('analysing', 'needs_you')).toBe('needs_you');
    expect(turnEvent('done', 'needs_you')).toBe('needs_you');
    expect(turnEvent(null, 'needs_you')).toBe('needs_you');
  });

  test('the turn stopped without an answer', () => {
    expect(turnEvent('quiet', 'unfinished')).toBe('failed');
    expect(turnEvent('sending', 'not_delivered')).toBe('failed');
  });
});

describe('what is not a moment', () => {
  test('nothing changed', () => {
    expect(turnEvent('writing', 'writing')).toBe(null);
    expect(turnEvent(null, null)).toBe(null);
  });

  test('the steps of a turn: one phase of work to another', () => {
    expect(turnEvent('sending', 'waiting')).toBe(null);
    expect(turnEvent('waiting', 'analysing')).toBe(null);
    expect(turnEvent('analysing', 'writing')).toBe(null);
    expect(turnEvent('writing', 'analysing')).toBe(null);
    expect(turnEvent('analysing', 'quiet')).toBe(null);
    expect(turnEvent('quiet', 'writing')).toBe(null);
  });

  test('a receipt that goes away', () => {
    expect(turnEvent('done', null)).toBe(null);
    expect(turnEvent('new_reply', null)).toBe(null);
  });

  test('one failure turning into the other is said once', () => {
    expect(turnEvent('not_delivered', 'unfinished')).toBe(null);
  });

  test('a request only somebody else can answer', () => {
    expect(turnEvent('analysing', 'waiting_decision')).toBe(null);
  });

  test('the same reply seen from two sources is said once', () => {
    expect(turnEvent('done', 'new_reply')).toBe(null);
  });
});

describe('the words', () => {
  test('every moment is said aloud', () => {
    expect(SAY_KEYS.started).toBe('turn.say_started');
    expect(SAY_KEYS.replied).toBe('turn.say_replied');
    expect(SAY_KEYS.needs_you).toBe('turn.say_needs_you');
    expect(SAY_KEYS.failed).toBe('turn.say_failed');
  });

  test('a tab title is not changed for a turn that only started', () => {
    expect(TITLE_KEYS.started).toBe(null);
    expect(TITLE_KEYS.replied).toBe('turn.title_replied');
    expect(TITLE_KEYS.needs_you).toBe('turn.title_needs_you');
    expect(TITLE_KEYS.failed).toBe('turn.title_failed');
  });
});

describe('of two moments, the tab title keeps', () => {
  test('a failure over a request, a request over a reply', () => {
    expect(moreUrgent('replied', 'needs_you')).toBe('needs_you');
    expect(moreUrgent('needs_you', 'replied')).toBe('needs_you');
    expect(moreUrgent('needs_you', 'failed')).toBe('failed');
    expect(moreUrgent(null, 'replied')).toBe('replied');
  });
});
