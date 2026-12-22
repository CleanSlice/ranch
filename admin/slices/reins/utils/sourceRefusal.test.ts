import { describe, expect, test } from 'bun:test';
import { throwIfSourceRefused } from './sourceRefusal';

const thrown = (fn: () => void): string => {
  try {
    fn();
  } catch (err) {
    return (err as Error).message;
  }
  return '';
};

describe('throwIfSourceRefused', () => {
  test('a source that was added passes', () => {
    expect(thrown(() => throwIfSourceRefused({ data: { data: { id: 's-1' } } }))).toBe('');
    expect(thrown(() => throwIfSourceRefused({ error: null }))).toBe('');
  });

  test('a refused address is said in the API’s sentence, as received', () => {
    const sentence =
      'This address cannot be added as a source. Only https addresses are accepted, and «docs.example.com» was given over plain http. If it is a host of this installation, the Owner can allow it under Settings → Internal hosts.';
    expect(
      thrown(() =>
        throwIfSourceRefused({
          error: { code: 'OUTSIDE_ADDRESS_REFUSED', reason: 'scheme', message: sentence },
          response: { status: 400 },
        }),
      ),
    ).toBe(sentence);
  });

  test('a validation answer with several sentences is joined', () => {
    expect(
      thrown(() =>
        throwIfSourceRefused({
          error: { message: ['url must be a URL address', 'name should not be empty'] },
          response: { status: 400 },
        }),
      ),
    ).toBe('url must be a URL address name should not be empty');
  });

  test('a refusal without words says its status', () => {
    expect(thrown(() => throwIfSourceRefused({ error: {}, response: { status: 502 } }))).toBe(
      'The source was not added: HTTP 502',
    );
  });

  test('a request that got no answer says so', () => {
    expect(thrown(() => throwIfSourceRefused({ error: {} }))).toBe(
      'The source was not added: the API did not answer.',
    );
  });
});
