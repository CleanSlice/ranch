import { describe, expect, test } from 'bun:test';
import { originAllowed, parseOrigin } from './origin';

const origin = (text: string) => {
  const parsed = parseOrigin(text);
  return parsed.ok ? parsed.origin : null;
};

describe('parseOrigin', () => {
  test('scheme and host', () => {
    expect(origin('https://example.com')).toBe('https://example.com');
    expect(origin('http://localhost')).toBe('http://localhost');
    expect(origin('https://shop.example.co.uk')).toBe('https://shop.example.co.uk');
  });

  test('an optional port', () => {
    expect(origin('http://localhost:5173')).toBe('http://localhost:5173');
    expect(origin('http://127.0.0.1:8080')).toBe('http://127.0.0.1:8080');
    expect(origin('http://[::1]:3000')).toBe('http://[::1]:3000');
  });

  test('is trimmed, and a trailing slash is stripped', () => {
    expect(origin('  https://example.com  ')).toBe('https://example.com');
    expect(origin('https://example.com/')).toBe('https://example.com');
    expect(origin('https://example.com///')).toBe('https://example.com');
  });

  test('one form for scheme and host', () => {
    expect(origin('HTTPS://Example.COM')).toBe('https://example.com');
  });

  test('a path, a query or a fragment is refused', () => {
    expect(parseOrigin('https://example.com/chat')).toEqual({ ok: false });
    expect(parseOrigin('https://example.com/chat/')).toEqual({ ok: false });
    expect(parseOrigin('https://example.com?x=1')).toEqual({ ok: false });
    expect(parseOrigin('https://example.com#top')).toEqual({ ok: false });
  });

  test('a missing or foreign scheme is refused', () => {
    expect(parseOrigin('example.com')).toEqual({ ok: false });
    expect(parseOrigin('//example.com')).toEqual({ ok: false });
    expect(parseOrigin('ftp://example.com')).toEqual({ ok: false });
    expect(parseOrigin('https://')).toEqual({ ok: false });
  });

  test('a space is refused', () => {
    expect(parseOrigin('https://exa mple.com')).toEqual({ ok: false });
    expect(parseOrigin('https://a.test https://b.test')).toEqual({ ok: false });
  });

  test('a star in front of the host stands for subdomains', () => {
    expect(origin('https://*.example.com')).toBe('https://*.example.com');
    expect(origin('HTTPS://*.Dev.Example.com/')).toBe('https://*.dev.example.com');
    expect(origin('http://*.localhost:3000')).toBe('http://*.localhost:3000');
  });

  test('any other wildcard is refused', () => {
    for (const text of [
      '*',
      'https://*',
      'https://*.com',
      'https://*example.com',
      'https://a.*.example.com',
      'https://*.*.example.com',
      'https://example.*',
      '*://example.com',
      'https://example.com:*',
      'http://*.127.0.0.1',
      'http://*.[::1]',
    ]) {
      expect(parseOrigin(text)).toEqual({ ok: false });
    }
  });

  test('the default port is left out, as a browser does', () => {
    expect(origin('https://example.com:443')).toBe('https://example.com');
    expect(origin('http://*.example.com:80')).toBe('http://*.example.com');
    expect(origin('http://example.com:443')).toBe('http://example.com:443');
  });

  test('a port that is not one is refused', () => {
    expect(parseOrigin('http://localhost:')).toEqual({ ok: false });
    expect(parseOrigin('http://localhost:0')).toEqual({ ok: false });
    expect(parseOrigin('http://localhost:99999')).toEqual({ ok: false });
    expect(parseOrigin('http://localhost:abc')).toEqual({ ok: false });
  });

  test('nothing typed is refused', () => {
    expect(parseOrigin('')).toEqual({ ok: false });
    expect(parseOrigin('   ')).toEqual({ ok: false });
    expect(parseOrigin('/')).toEqual({ ok: false });
  });
});

describe('originAllowed', () => {
  const allowed = ['https://*.example.com', 'http://localhost:5173'];
  const lets = (from: string) => originAllowed(allowed, from);

  test('an exact entry', () => {
    expect(lets('http://localhost:5173')).toBe(true);
    expect(lets('http://localhost:5174')).toBe(false);
  });

  test('any subdomain of a wildcard, however deep', () => {
    expect(lets('https://shop.example.com')).toBe(true);
    expect(lets('https://a.b.example.com')).toBe(true);
  });

  test('not the bare domain, another scheme, another port', () => {
    expect(lets('https://example.com')).toBe(false);
    expect(lets('http://shop.example.com')).toBe(false);
    expect(lets('https://shop.example.com:8443')).toBe(false);
  });

  test('not a host that only looks like it', () => {
    expect(lets('https://evilexample.com')).toBe(false);
    expect(lets('https://shop.example.com.evil.test')).toBe(false);
    expect(lets('https://evil.test/.example.com')).toBe(false);
    expect(lets('https://evil.test?.example.com')).toBe(false);
    expect(lets('https://.example.com')).toBe(false);
    expect(lets('null')).toBe(false);
  });

  test('a stored entry the rule would refuse lets nobody in', () => {
    expect(originAllowed(['https://*.com'], 'https://example.com')).toBe(false);
    expect(originAllowed(['*'], 'https://example.com')).toBe(false);
  });
});
