import { ExecutionContext, HttpException } from '@nestjs/common';
import { ShareRateLimitGuard } from './shareRateLimit.guard';

function call(
  guard: ShareRateLimitGuard,
  route: string,
  ip: string,
): { passed: boolean; retryAfter?: string; body?: unknown } {
  const headers: Record<string, string> = {};
  const handler = { [route]: () => undefined }[route];
  const context = {
    getHandler: () => handler,
    switchToHttp: () => ({
      getRequest: () => ({ ip }),
      getResponse: () => ({
        setHeader: (name: string, value: string) => {
          headers[name] = value;
        },
      }),
    }),
  } as unknown as ExecutionContext;
  try {
    return { passed: guard.canActivate(context) };
  } catch (err) {
    if (!(err instanceof HttpException)) throw err;
    expect(err.getStatus()).toBe(429);
    return {
      passed: false,
      retryAfter: headers['Retry-After'],
      body: err.getResponse(),
    };
  }
}

const times = (n: number, fn: () => { passed: boolean }) =>
  Array.from({ length: n }, fn).filter((r) => r.passed).length;

describe('ShareRateLimitGuard', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-21T10:00:00Z'));
  });
  afterEach(() => jest.useRealTimers());

  it('lets one address resolve 60 times a minute, refuses the next with the wait, and opens again after it', () => {
    const guard = new ShareRateLimitGuard();
    expect(times(60, () => call(guard, 'resolve', '203.0.113.7'))).toBe(60);

    jest.advanceTimersByTime(20_000);
    const refused = call(guard, 'resolve', '203.0.113.7');
    expect(refused.passed).toBe(false);
    expect(refused.retryAfter).toBe('40');
    expect(refused.body).toEqual({
      code: 'RATE_LIMITED',
      message: 'Too many requests from this address. Try again later.',
      retryAfterSec: 40,
    });

    jest.advanceTimersByTime(40_000);
    expect(call(guard, 'resolve', '203.0.113.7').passed).toBe(true);
  });

  it('counts each address and each route on its own', () => {
    const guard = new ShareRateLimitGuard();
    times(60, () => call(guard, 'resolve', '203.0.113.7'));
    expect(call(guard, 'resolve', '203.0.113.7').passed).toBe(false);
    expect(call(guard, 'resolve', '203.0.113.8').passed).toBe(true);
    expect(call(guard, 'enter', '203.0.113.7').passed).toBe(true);
  });

  it('holds an address that enters to 20 a minute and to 100 an hour', () => {
    const guard = new ShareRateLimitGuard();
    let passed = 0;
    for (let minute = 0; minute < 6; minute += 1) {
      passed += times(25, () => call(guard, 'enter', '203.0.113.7'));
      jest.advanceTimersByTime(60_000);
    }
    // Five full minutes of 20, then the hour is full.
    expect(passed).toBe(100);
    const refused = call(guard, 'enter', '203.0.113.7');
    expect(refused.passed).toBe(false);
    expect(Number(refused.retryAfter)).toBe(54 * 60);

    jest.advanceTimersByTime(54 * 60_000);
    expect(call(guard, 'enter', '203.0.113.7').passed).toBe(true);
  });

  it('does not count a route it has no limit for', () => {
    const guard = new ShareRateLimitGuard();
    expect(times(500, () => call(guard, 'other', '203.0.113.7'))).toBe(500);
  });
});
