import { describe, expect, test } from 'bun:test';
import {
  DEFAULT_RETRY_MS,
  healthUrl,
  parseRetryAfter,
  probeHealth,
} from './healthProbe';

const API = 'https://api.example.com/';

function answer(status: number, body: unknown, headers: Record<string, string> = {}) {
  return (async () =>
    new Response(typeof body === 'string' ? body : JSON.stringify(body), {
      status,
      headers,
    })) as unknown as typeof fetch;
}

// The edge's answer while no API pod is ready (k8s/deploy/31-api-maintenance.yaml).
const EDGE_MAINTENANCE = answer(503, { statusCode: 503, code: 'MAINTENANCE' }, {
  'X-Ranch-Maintenance': '1',
  'Retry-After': '10',
});

describe('probeHealth tells an update from everything else (RANCH-84)', () => {
  test('a live API is up', async () => {
    expect(await probeHealth(API, answer(200, { status: 'ok' }))).toEqual({
      verdict: 'up',
      retryAfterMs: null,
    });
  });

  test('the edge marker is maintenance, and its Retry-After is kept', async () => {
    expect(await probeHealth(API, EDGE_MAINTENANCE)).toEqual({
      verdict: 'maintenance',
      retryAfterMs: 10_000,
    });
  });

  test('the body alone is enough when a proxy drops the header', async () => {
    const res = await probeHealth(API, answer(503, { code: 'MAINTENANCE' }));
    expect(res.verdict).toBe('maintenance');
  });

  test('a bare 503 without the marker is not called maintenance', async () => {
    const res = await probeHealth(API, answer(503, 'Service Unavailable'));
    expect(res.verdict).toBe('unreachable');
  });

  test('the marker on 502 or 504 is maintenance too: the edge keeps the caught status', async () => {
    for (const status of [502, 504]) {
      const res = await probeHealth(
        API,
        answer(status, { statusCode: 503, code: 'MAINTENANCE' }, { 'X-Ranch-Maintenance': '1' }),
      );
      expect(res.verdict).toBe('maintenance');
    }
  });

  test('the marker outside the gateway statuses is not maintenance', async () => {
    for (const status of [500, 501, 505]) {
      const res = await probeHealth(API, answer(status, { code: 'MAINTENANCE' }));
      expect(res.verdict).toBe('unreachable');
    }
  });

  test('a bare 502 without the marker is not called maintenance', async () => {
    const res = await probeHealth(API, answer(502, 'Bad Gateway'));
    expect(res.verdict).toBe('unreachable');
  });

  test('no answer at all (offline, CORS) is unreachable', async () => {
    const failing = (async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
    expect((await probeHealth(API, failing)).verdict).toBe('unreachable');
  });

  test('the probe is a simple request: no credentials, nothing cached', async () => {
    let seen: { url: string; init?: RequestInit } | null = null;
    const spy = (async (url: string, init?: RequestInit) => {
      seen = { url, init };
      return new Response('{}', { status: 200 });
    }) as unknown as typeof fetch;
    await probeHealth(API, spy);
    expect(seen!.url).toBe('https://api.example.com/health');
    expect(seen!.init?.credentials).toBe('omit');
    expect(seen!.init?.cache).toBe('no-store');
    expect(seen!.init?.headers).toBe(undefined);
  });
});

describe('helpers', () => {
  test('healthUrl drops trailing slashes', () => {
    expect(healthUrl('https://api.example.com//')).toBe('https://api.example.com/health');
    expect(healthUrl('http://localhost:3333')).toBe('http://localhost:3333/health');
  });

  test('Retry-After is clamped to 3-30 s and falls back on garbage', () => {
    expect(parseRetryAfter('1')).toBe(3_000);
    expect(parseRetryAfter('10')).toBe(10_000);
    expect(parseRetryAfter('600')).toBe(30_000);
    expect(parseRetryAfter(null)).toBe(DEFAULT_RETRY_MS);
    expect(parseRetryAfter('Wed, 21 Oct 2026 07:28:00 GMT')).toBe(DEFAULT_RETRY_MS);
  });
});
