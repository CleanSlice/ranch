import { describe, expect, test } from 'bun:test';
import { throwIfSettingRefused } from './settingRefusal';

const thrown = (fn: () => void): string => {
  try {
    fn();
  } catch (err) {
    return (err as Error).message;
  }
  return '';
};

describe('throwIfSettingRefused', () => {
  test('a success passes', () => {
    expect(thrown(() => throwIfSettingRefused({ data: { data: {} } }, 'Saving'))).toBe('');
    expect(thrown(() => throwIfSettingRefused({ error: null }, 'Saving'))).toBe('');
    // A remove answers no body at all, and that is its success.
    expect(thrown(() => throwIfSettingRefused({ response: { status: 200 } }, 'Removing'))).toBe('');
  });

  test('a refusal throws the API’s sentence as received, with nothing added', () => {
    const sentence =
      '«integrations.s3_bucket» is the bucket agents’ files and secret stores are kept in. Only the Owner can change it.';
    expect(
      thrown(() =>
        throwIfSettingRefused(
          {
            error: { statusCode: 403, code: 'DESTINATION_OWNER_ONLY', message: sentence },
            response: { status: 403 },
          },
          'Saving',
        ),
      ),
    ).toBe(sentence);
  });

  test('a validation answer with several sentences is joined', () => {
    expect(
      thrown(() =>
        throwIfSettingRefused(
          { error: { message: ['value must be a string', 'valueType is unknown'] }, response: { status: 400 } },
          'Saving',
        ),
      ),
    ).toBe('value must be a string valueType is unknown');
  });

  test('a refusal without words says its status', () => {
    expect(
      thrown(() => throwIfSettingRefused({ error: {}, response: { status: 500 } }, 'Saving')),
    ).toBe('Saving failed: HTTP 500');
  });

  test('no answer at all says so', () => {
    expect(
      thrown(() => throwIfSettingRefused({ error: {} }, 'Saving')).includes('the API did not answer'),
    ).toBe(true);
  });
});
