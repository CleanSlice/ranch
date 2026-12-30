import { expect, test } from 'bun:test';

import { returnPath } from './returnPath';

test('a page of this console is kept, with its query', () => {
  expect(returnPath('/connect/authorize?client_id=a')).toBe('/connect/authorize?client_id=a');
});

test('anything else is not a page of this console', () => {
  for (const other of ['//example.com', '/\\example.com', 'https://example.com', '', undefined, ['/a']]) {
    expect(returnPath(other)).toBe(null);
  }
});
