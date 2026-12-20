import { describe, expect, test } from 'bun:test';
import { throwIfMcpServerRefused } from './mcpServerRefusal';

const thrown = (fn: () => void): string => {
  try {
    fn();
  } catch (err) {
    return (err as Error).message;
  }
  return '';
};

describe('throwIfMcpServerRefused', () => {
  test('a success passes', () => {
    expect(thrown(() => throwIfMcpServerRefused({ data: { data: {} } }, 'Saving'))).toBe('');
    expect(thrown(() => throwIfMcpServerRefused({ error: null }, 'Saving'))).toBe('');
  });

  test('a refused address is said in the API’s sentence, as received', () => {
    const sentence =
      'This address cannot be used for a tool server. Only https addresses are accepted, and «tools.example.com» was given over plain http. If it is a host of this installation, the Owner can allow it under Settings → Internal hosts.';
    expect(
      thrown(() =>
        throwIfMcpServerRefused(
          {
            error: { code: 'OUTSIDE_ADDRESS_REFUSED', reason: 'scheme', message: sentence },
            response: { status: 400 },
          },
          'Saving',
        ),
      ),
    ).toBe(sentence);
  });

  test('a validation answer with several sentences is joined', () => {
    expect(
      thrown(() =>
        throwIfMcpServerRefused(
          { error: { message: ['name should not be empty', 'url must be a URL address'] }, response: { status: 400 } },
          'Saving',
        ),
      ),
    ).toBe('name should not be empty url must be a URL address');
  });

  test('a refusal without words says its status', () => {
    expect(
      thrown(() => throwIfMcpServerRefused({ error: {}, response: { status: 500 } }, 'Saving the MCP server')),
    ).toBe('Saving the MCP server failed: HTTP 500');
  });

  test('a request that got no answer says so', () => {
    expect(thrown(() => throwIfMcpServerRefused({ error: {} }, 'Saving the MCP server'))).toContain(
      'the API did not answer',
    );
  });
});
