import { describe, expect, test } from 'bun:test';
import { partState } from './partState';

describe('partState', () => {
  test('content on screen is shown, whatever the request is doing', () => {
    expect(partState({ status: 'idle', hasContent: true }).state).toBe('shown');
    expect(partState({ status: 'pending', hasContent: true }).state).toBe('shown');
    expect(partState({ status: 'success', hasContent: true }).state).toBe('shown');
    expect(partState({ status: 'error', hasContent: true }).state).toBe('shown');
  });

  test('nothing to show and no answer yet is loading', () => {
    // `idle` too: a request that does not block starts just before the first
    // render, so during setup it has not started yet.
    expect(partState({ status: 'idle', hasContent: false }).state).toBe('loading');
    expect(partState({ status: 'pending', hasContent: false }).state).toBe('loading');
  });

  test('empty is said only after the server has answered', () => {
    expect(partState({ status: 'success', hasContent: false }).state).toBe('empty');
  });

  test('a failed request is failed, never empty', () => {
    expect(partState({ status: 'error', hasContent: false }).state).toBe('failed');
  });

  test('a refresh that fails behind content is flagged, and only then', () => {
    expect(partState({ status: 'error', hasContent: true }).refreshFailed).toBe(true);
    expect(partState({ status: 'error', hasContent: false }).refreshFailed).toBe(false);
    expect(partState({ status: 'success', hasContent: true }).refreshFailed).toBe(false);
    expect(partState({ status: 'pending', hasContent: true }).refreshFailed).toBe(false);
  });
});
