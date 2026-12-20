import { describe, expect, test } from 'bun:test';
import { throwIfUserWriteRefused, userWriteFailure } from './userRefusal';

function thrownBy(run: () => void): string {
  try {
    run();
  } catch (err) {
    return (err as Error).message;
  }
  return '';
}

describe('a refused write of an account', () => {
  test('a write that went through throws nothing', () => {
    expect(thrownBy(() => throwIfUserWriteRefused({ data: { id: 'u1' } }, 'Creating the user'))).toBe('');
  });

  test('the sentences of a refused body are shown as received', () => {
    const res = {
      error: {
        statusCode: 400,
        message: ['password must be shorter than or equal to 1024 characters'],
      },
      response: { status: 400 },
    };
    expect(thrownBy(() => throwIfUserWriteRefused(res, 'Creating the user'))).toBe(
      'password must be shorter than or equal to 1024 characters',
    );
  });

  test('a single sentence is shown as received', () => {
    const res = {
      error: { code: 'ACCESS_EXCEEDS_CEILING', message: 'Only the Owner can give it more.' },
      response: { status: 403 },
    };
    expect(thrownBy(() => throwIfUserWriteRefused(res, 'Saving the user'))).toBe(
      'Only the Owner can give it more.',
    );
  });

  test('a refusal without words names its status', () => {
    const res = { error: {}, response: { status: 500 } };
    expect(thrownBy(() => throwIfUserWriteRefused(res, 'Creating the user'))).toBe(
      'Creating the user failed: HTTP 500',
    );
  });

  test('no answer at all says where to look', () => {
    const message = thrownBy(() => throwIfUserWriteRefused({ error: {} }, 'Creating the user'));
    expect(message.startsWith('Creating the user failed: the API did not answer.')).toBe(true);
  });

  test('a form falls back to its own words when nothing was said', () => {
    expect(userWriteFailure(new Error('Email is taken.'), 'The user was not created.')).toBe('Email is taken.');
    expect(userWriteFailure(undefined, 'The user was not created.')).toBe('The user was not created.');
  });
});
