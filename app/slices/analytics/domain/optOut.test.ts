import { describe, expect, test } from 'bun:test';
import { optOutStoredValue, resolveOptOut } from './optOut';

const STORED = optOutStoredValue();

describe('resolveOptOut', () => {
  test('a plain visitor is counted', () => {
    expect(resolveOptOut('', null)).toEqual({ off: false, write: null });
    expect(resolveOptOut('?utm_source=news', null)).toEqual({ off: false, write: null });
  });

  test('?analytics=off turns it off and asks to remember it', () => {
    expect(resolveOptOut('?analytics=off', null)).toEqual({ off: true, write: 'set' });
    expect(resolveOptOut('?utm_source=x&analytics=OFF', null)).toEqual({ off: true, write: 'set' });
  });

  test('a remembered marker keeps it off without the parameter', () => {
    expect(resolveOptOut('', STORED)).toEqual({ off: true, write: null });
    expect(resolveOptOut('?analytics=off', STORED)).toEqual({ off: true, write: null });
  });

  test('?analytics=on clears the marker', () => {
    expect(resolveOptOut('?analytics=on', STORED)).toEqual({ off: false, write: 'clear' });
    expect(resolveOptOut('?analytics=on', null)).toEqual({ off: false, write: null });
  });

  test('another value of the parameter changes nothing', () => {
    expect(resolveOptOut('?analytics=1', null)).toEqual({ off: false, write: null });
    expect(resolveOptOut('?analytics=', STORED)).toEqual({ off: true, write: null });
  });

  test('a stored value that is not the marker does not count', () => {
    expect(resolveOptOut('', 'true')).toEqual({ off: false, write: null });
  });
});
