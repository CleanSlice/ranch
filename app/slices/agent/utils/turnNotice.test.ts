import { describe, expect, test } from 'bun:test';
import { claimNotice, feedNotices, mayAsk, noticeState, noticesKey } from './turnNotice';

const at = (kind: string) => ({ kind, since: 1 });

describe('noticeState', () => {
  test('is on only when both the person and the browser said yes', () => {
    expect(noticeState('granted', true)).toBe('on');
    expect(noticeState('granted', false)).toBe('off');
    expect(noticeState('default', true)).toBe('off');
  });
  test('a refusal and a missing API are told apart', () => {
    expect(noticeState('denied', true)).toBe('blocked');
    expect(noticeState(null, true)).toBe('unsupported');
  });
  test('the choice belongs to an account', () => {
    expect(noticesKey(null)).toBe(null);
    expect(noticesKey('u1') === noticesKey('u2')).toBe(false);
  });
});

describe('mayAsk', () => {
  test('once, and only while the browser has no answer', () => {
    expect(mayAsk('default', false)).toBe(true);
    expect(mayAsk('default', true)).toBe(false);
    // Allowed and then switched off in the profile: that is an answer.
    expect(mayAsk('granted', false)).toBe(false);
    expect(mayAsk('denied', false)).toBe(false);
    expect(mayAsk(null, false)).toBe(false);
  });
});

describe('feedNotices', () => {
  test('tells a reply and an unfinished turn, not work and not old news', () => {
    const before = { a: at('writing'), b: at('waiting'), d: at('new_reply') };
    const now = { a: at('new_reply'), b: at('unfinished'), c: at('waiting'), d: at('new_reply') };
    expect(feedNotices(before, now)).toEqual([
      { agentId: 'a', event: 'replied' },
      { agentId: 'b', event: 'failed' },
    ]);
  });
});

describe('claimNotice', () => {
  const first = claimNotice({}, 'a', 'replied', 1000)!;
  test('the second tab does not get the same moment', () => {
    expect(claimNotice(first, 'a', 'replied', 1400)).toBe(null);
  });
  test('another agent and the next reply are moments of their own', () => {
    expect(claimNotice(first, 'b', 'replied', 1400) === null).toBe(false);
    expect(claimNotice(first, 'a', 'replied', 7000) === null).toBe(false);
  });
  test('a decision is told over a reply, never the other way round', () => {
    expect(claimNotice(first, 'a', 'needs_you', 1400) === null).toBe(false);
    const asked = claimNotice({}, 'a', 'needs_you', 1000)!;
    expect(claimNotice(asked, 'a', 'replied', 1400)).toBe(null);
  });
  test('a failure seen late by a sleeping tab is still the same one, a reply after it is not', () => {
    const failed = claimNotice({}, 'a', 'failed', 1000)!;
    expect(claimNotice(failed, 'a', 'failed', 50_000)).toBe(null);
    expect(claimNotice(failed, 'a', 'replied', 10_000) === null).toBe(false);
  });
});
