import { describe, expect, test } from 'bun:test';
import { defaultLlm, type ILlmChoice } from './defaultLlm';

const llm = (id: string, over: Partial<ILlmChoice> = {}): ILlmChoice => ({
  id,
  status: 'active',
  supportsChat: true,
  createdAt: '2026-12-01T10:00:00.000Z',
  ...over,
});

describe('defaultLlm', () => {
  test('no credentials: none', () => {
    expect(defaultLlm([], null)).toBe(null);
  });

  test('only inactive or embedding-only credentials: none', () => {
    const list = [
      llm('off', { status: 'inactive' }),
      llm('embed', { supportsChat: false }),
    ];
    expect(defaultLlm(list, null)).toBe(null);
  });

  test('exactly one active chat model: that one', () => {
    const list = [llm('only'), llm('off', { status: 'inactive' })];
    expect(defaultLlm(list, null)).toBe('only');
  });

  test('one active chat model wins over a Rancher model that is not usable', () => {
    const list = [llm('only'), llm('old', { status: 'inactive' })];
    expect(defaultLlm(list, 'old')).toBe('only');
  });

  test('several, the Rancher model among them: the Rancher model', () => {
    const list = [
      llm('first', { createdAt: '2026-11-01T00:00:00.000Z' }),
      llm('rancher', { createdAt: '2026-12-02T00:00:00.000Z' }),
    ];
    expect(defaultLlm(list, 'rancher')).toBe('rancher');
  });

  test('several, no Rancher model: the earliest connected, whatever the order', () => {
    const list = [
      llm('late', { createdAt: '2026-12-03T00:00:00.000Z' }),
      llm('early', { createdAt: '2026-11-01T00:00:00.000Z' }),
      llm('mid', { createdAt: '2026-11-20T00:00:00.000Z' }),
    ];
    expect(defaultLlm(list, null)).toBe('early');
    expect(defaultLlm([...list].reverse(), null)).toBe('early');
  });

  test('several, the Rancher model is inactive: the earliest connected', () => {
    const list = [
      llm('late', { createdAt: '2026-12-03T00:00:00.000Z' }),
      llm('early', { createdAt: '2026-11-01T00:00:00.000Z' }),
      llm('rancher', { status: 'inactive', createdAt: '2026-10-01T00:00:00.000Z' }),
    ];
    expect(defaultLlm(list, 'rancher')).toBe('early');
  });
});
