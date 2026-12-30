import { describe, expect, test } from 'bun:test';
import { isReturnAddress } from './mcpConnection.types';

// The line that leaves the consent page (RANCH-123): the API has already
// held the address to this rule, and the page asks once more.
describe('isReturnAddress', () => {
  test('lets the browser go to the client’s site, this computer, or an application’s own scheme', () => {
    expect(isReturnAddress('https://client.example.com/callback?code=x')).toBe(true);
    expect(isReturnAddress('http://localhost:8787/callback')).toBe(true);
    expect(isReturnAddress('http://127.0.0.1:3000/cb')).toBe(true);
    expect(isReturnAddress('com.example.app:/callback')).toBe(true);
  });

  test('never to a script, a data address, or plain http on another machine', () => {
    expect(isReturnAddress('javascript:alert(1)')).toBe(false);
    expect(isReturnAddress('data:text/html,x')).toBe(false);
    expect(isReturnAddress('http://client.example.com/callback')).toBe(false);
    expect(isReturnAddress('not an address')).toBe(false);
  });
});
