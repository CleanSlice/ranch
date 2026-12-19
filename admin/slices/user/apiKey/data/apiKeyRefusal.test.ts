import { describe, expect, test } from 'bun:test';
import { ApiKeyRefusal, throwIfApiKeyRefused } from './apiKeyRefusal';

const caught = (fn: () => void): ApiKeyRefusal | null => {
  try {
    fn();
  } catch (err) {
    return err as ApiKeyRefusal;
  }
  return null;
};

describe('throwIfApiKeyRefused', () => {
  test('a created key and an answer with no body pass', () => {
    expect(caught(() => throwIfApiKeyRefused({ data: { data: { key: 'rk_x' } } }, 'Creating'))).toBe(null);
    expect(caught(() => throwIfApiKeyRefused({ response: { status: 204 } }, 'Revoking'))).toBe(null);
    expect(caught(() => throwIfApiKeyRefused({ error: null }, 'Creating'))).toBe(null);
  });

  test('a refusal keeps the API’s sentence as received, and its code', () => {
    const sentence =
      'Your account does not reach every agent of this Ranch, and an API key is not held to the agents of the account that issued it. No key was created. Ask the Owner to issue it.';
    const refusal = caught(() =>
      throwIfApiKeyRefused(
        {
          error: { statusCode: 403, code: 'KEY_ISSUER_LIMITED', message: sentence },
          response: { status: 403 },
        },
        'Creating the key',
      ),
    );
    expect(refusal?.message).toBe(sentence);
    expect(refusal?.code).toBe('KEY_ISSUER_LIMITED');
    expect(refusal?.status).toBe(403);
  });

  test('a validation answer with several sentences is joined', () => {
    const refusal = caught(() =>
      throwIfApiKeyRefused(
        {
          error: { message: ['name must be longer than or equal to 2 characters', 'scopes should not be empty'] },
          response: { status: 400 },
        },
        'Creating the key',
      ),
    );
    expect(refusal?.message).toBe(
      'name must be longer than or equal to 2 characters scopes should not be empty',
    );
    expect(refusal?.code).toBe(null);
  });

  test('a refusal without words says its status, and no answer says so', () => {
    expect(
      caught(() => throwIfApiKeyRefused({ error: {}, response: { status: 500 } }, 'Creating the key'))
        ?.message,
    ).toBe('Creating the key failed: HTTP 500');
    expect(
      caught(() => throwIfApiKeyRefused({ error: {} }, 'Creating the key'))?.message.includes(
        'the API did not answer',
      ),
    ).toBe(true);
  });
});
