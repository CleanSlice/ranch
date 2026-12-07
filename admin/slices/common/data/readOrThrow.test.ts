import { describe, expect, test } from 'bun:test';
import { throwIfReadFailed } from './readOrThrow';

const thrown = (fn: () => void): string => {
  try {
    fn();
  } catch (err) {
    return (err as Error).message;
  }
  return '';
};

describe('throwIfReadFailed', () => {
  test('a success passes', () => {
    expect(thrown(() => throwIfReadFailed({ data: { data: [] }, response: { status: 200 } }, 'Users'))).toBe('');
    expect(thrown(() => throwIfReadFailed({ data: [], error: undefined }, 'Users'))).toBe('');
    expect(thrown(() => throwIfReadFailed({ data: [], error: null }, 'Users'))).toBe('');
  });

  test('a refusal throws, in the words the API sent', () => {
    expect(
      thrown(() =>
        throwIfReadFailed({ error: { message: 'Forbidden resource' }, response: { status: 403 } }, 'Users'),
      ),
    ).toBe('Users could not be loaded: Forbidden resource');
  });

  test('a refusal without words throws with its status', () => {
    expect(
      thrown(() => throwIfReadFailed({ error: {}, response: { status: 500 } }, 'Users')),
    ).toBe('Users could not be loaded: HTTP 500');
  });

  test('no answer at all throws: the client leaves an empty object as the error', () => {
    const message = thrown(() => throwIfReadFailed({ error: {} }, 'Users'));
    expect(message.startsWith('Users could not be loaded: the API did not answer.')).toBe(true);
    expect(thrown(() => throwIfReadFailed({ error: {}, response: null }, 'Users')) === message).toBe(true);
  });

  test('not found throws for a list', () => {
    expect(
      thrown(() => throwIfReadFailed({ error: { message: 'Not Found' }, response: { status: 404 } }, 'Users')),
    ).toBe('Users could not be loaded: Not Found');
  });

  test('not found is an answer for one record', () => {
    expect(
      thrown(() =>
        throwIfReadFailed(
          { error: { message: 'Not Found' }, response: { status: 404 } },
          'User',
          { allowNotFound: true },
        ),
      ),
    ).toBe('');
  });

  test('any other refusal still throws for one record', () => {
    expect(
      thrown(() =>
        throwIfReadFailed({ error: {}, response: { status: 500 } }, 'User', { allowNotFound: true }),
      ),
    ).toBe('User could not be loaded: HTTP 500');
  });
});
