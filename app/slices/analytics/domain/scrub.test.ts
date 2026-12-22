import { describe, expect, test } from 'bun:test';
import { cleanUrl, scrubEvent, type ScrubbableEvent } from './scrub';

const ORIGIN = 'https://ranch.example.com';

function ev(event: string, properties: Record<string, unknown>, extra: Partial<ScrubbableEvent> = {}): ScrubbableEvent {
  return { uuid: 'u', event, properties, ...extra };
}

describe('cleanUrl', () => {
  test('own origin: query dropped except utm, hash dropped', () => {
    expect(cleanUrl(`${ORIGIN}/share?token=abc#x`, ORIGIN)).toBe(`${ORIGIN}/share`);
    expect(cleanUrl(`${ORIGIN}/?utm_source=a&ref=b&utm_campaign=c`, ORIGIN)).toBe(
      `${ORIGIN}/?utm_source=a&utm_campaign=c`,
    );
  });

  test('own origin: language prefix kept in the URL, ids replaced', () => {
    expect(cleanUrl(`${ORIGIN}/ru/chats/0b6b1c1e-1111-4a5b-9c9c-1234567890ab`, ORIGIN)).toBe(
      `${ORIGIN}/ru/chats/:id`,
    );
    expect(cleanUrl(`${ORIGIN}/agents/cmabc123def456ghi789`, ORIGIN)).toBe(`${ORIGIN}/agents/:id`);
  });

  test('another origin is kept as it is', () => {
    expect(cleanUrl('https://news.example.org/a?b=1', ORIGIN)).toBe('https://news.example.org/a?b=1');
  });

  test('not a URL is returned unchanged', () => {
    expect(cleanUrl('$direct', ORIGIN)).toBe('$direct');
  });
});

describe('scrubEvent', () => {
  test('cleans every URL-shaped property of the own origin', () => {
    const out = scrubEvent(
      ev('$pageview', {
        $current_url: `${ORIGIN}/share?token=abc`,
        $initial_current_url: `${ORIGIN}/share?token=abc`,
        $referrer: `${ORIGIN}/chats/0b6b1c1e-1111-4a5b-9c9c-1234567890ab`,
        $initial_referrer: 'https://news.example.org/a?b=1',
        $pathname: '/share',
        anything: `see ${ORIGIN}/share?token=abc`,
      }),
      ORIGIN,
    );
    expect(out?.properties.$current_url).toBe(`${ORIGIN}/share`);
    expect(out?.properties.$initial_current_url).toBe(`${ORIGIN}/share`);
    expect(out?.properties.$referrer).toBe(`${ORIGIN}/chats/:id`);
    expect(out?.properties.$initial_referrer).toBe('https://news.example.org/a?b=1');
    expect(JSON.stringify(out).includes('abc')).toBe(false);
  });

  test('a $pathname keeps no language prefix', () => {
    expect(scrubEvent(ev('$pageview', { $pathname: '/ru/install' }), ORIGIN)?.properties.$pathname).toBe('/install');
  });

  test('every path property loses ids and query, not only $pathname', () => {
    const out = scrubEvent(
      ev('$pageview', {
        $pathname: '/chats/0b6b1c1e-1111-4a5b-9c9c-1234567890ab',
        $session_entry_pathname: '/ru/chats/0b6b1c1e-1111-4a5b-9c9c-1234567890ab?token=abc',
      }),
      ORIGIN,
    );
    expect(out?.properties.$pathname).toBe('/chats/:id');
    expect(out?.properties.$session_entry_pathname).toBe('/ru/chats/:id');
  });

  test('an event outside the catalogue and the allowed SDK events is dropped', () => {
    expect(scrubEvent(ev('$autocapture', {}), ORIGIN)).toBe(null);
    expect(scrubEvent(ev('$exception', {}), ORIGIN)).toBe(null);
    expect(scrubEvent(ev('custom_thing', {}), ORIGIN)).toBe(null);
    expect(scrubEvent(ev('chat_started', {}), ORIGIN)?.event).toBe('chat_started');
    expect(scrubEvent(ev('$identify', {}), ORIGIN)?.event).toBe('$identify');
  });

  test('person properties keep role and the SDK own ones only', () => {
    const out = scrubEvent(
      ev('$identify', {}, { $set: { role: 'User', email: 'a@b.c', name: 'N', $browser: 'Chrome' } }),
      ORIGIN,
    );
    expect(out?.$set).toEqual({ role: 'User', $browser: 'Chrome' });
  });

  test('any value with an at sign is removed', () => {
    const out = scrubEvent(
      ev('$pageview', { $current_url: `${ORIGIN}/`, note: 'mail me at a@b.c' }, { $set_once: { x: 'a@b.c' } }),
      ORIGIN,
    );
    expect('note' in (out?.properties ?? {})).toBe(false);
    expect(out?.$set_once).toEqual({});
  });
});
