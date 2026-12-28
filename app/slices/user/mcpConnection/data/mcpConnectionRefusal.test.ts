import { describe, expect, test } from 'bun:test';
import { McpConnectionRefusal, throwIfMcpConnectionRefused } from './mcpConnectionRefusal';

const caught = (fn: () => void): McpConnectionRefusal | null => {
  try {
    fn();
  } catch (err) {
    return err as McpConnectionRefusal;
  }
  return null;
};

describe('throwIfMcpConnectionRefused', () => {
  test('a created connection and an answer with no body pass', () => {
    expect(caught(() => throwIfMcpConnectionRefused({ data: { data: {} } }))).toBe(null);
    expect(caught(() => throwIfMcpConnectionRefused({ response: { status: 204 } }))).toBe(null);
    expect(caught(() => throwIfMcpConnectionRefused({ error: null }))).toBe(null);
  });

  test('a refusal keeps the API’s sentence as received, and its code', () => {
    const sentence = 'You already have 20 connections. Remove one you no longer use.';
    const refusal = caught(() =>
      throwIfMcpConnectionRefused({
        error: { statusCode: 400, code: 'CONNECTION_LIMIT', message: sentence },
        response: { status: 400 },
      }),
    );
    expect(refusal?.message).toBe(sentence);
    expect(refusal?.code).toBe('CONNECTION_LIMIT');
    expect(refusal?.status).toBe(400);
  });

  test('a validation answer with several sentences is joined', () => {
    const refusal = caught(() =>
      throwIfMcpConnectionRefused({
        error: { message: ['label should not be empty', 'days must be one of 30, 90, 365'] },
        response: { status: 400 },
      }),
    );
    expect(refusal?.message).toBe('label should not be empty days must be one of 30, 90, 365');
  });

  test('a refusal without words and no answer at all carry no sentence', () => {
    const silent = caught(() =>
      throwIfMcpConnectionRefused({ error: {}, response: { status: 500 } }),
    );
    expect(silent?.message).toBe('');
    expect(silent?.status).toBe(500);
    expect(caught(() => throwIfMcpConnectionRefused({ error: {} }))?.status).toBe(null);
  });
});
