import {
  CanActivate,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import type { Request, Response } from 'express';

const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;

interface ILimit {
  max: number;
  windowMs: number;
}

/**
 * How often one address may call each public share route (RANCH-93), by the
 * name of the controller method. Both are called once per page load, so the
 * numbers are far above a person and an office behind one address, and far
 * below a loop.
 *
 *  - `resolve`: 60 a minute. What it bounds is guessing tokens.
 *  - `enter`: 20 a minute, and 100 an hour because a proof seen for the
 *    first time writes a row: the hour is what keeps one address from
 *    filling the table.
 *
 * Messages are not counted here: the agent's own limits bound them.
 */
export const SHARE_RATE_LIMITS: Readonly<Record<string, readonly ILimit[]>> = {
  resolve: [{ max: 60, windowMs: MINUTE_MS }],
  enter: [
    { max: 20, windowMs: MINUTE_MS },
    { max: 100, windowMs: HOUR_MS },
  ],
};

/** Above this many counters the expired ones are dropped before a new one. */
const SWEEP_ABOVE = 10_000;

/**
 * Counts calls per address in fixed windows and answers 429 with
 * `Retry-After` when a window is full. `req.ip` is the caller's address
 * behind the proxies (`setup/proxy/trust-proxy.ts`).
 *
 * shortcut: the counters live in this process, which is right while the API
 * is one process (the hub and the chat are in memory too); move them to the
 * database or a shared store when the API runs as more than one.
 */
@Injectable()
export class ShareRateLimitGuard implements CanActivate {
  private readonly counters = new Map<
    string,
    { count: number; resetAt: number }
  >();

  canActivate(context: ExecutionContext): boolean {
    const route = context.getHandler().name;
    const limits = SHARE_RATE_LIMITS[route];
    if (!limits) return true;

    const http = context.switchToHttp();
    const address = http.getRequest<Request>().ip ?? 'unknown';
    const now = Date.now();
    if (this.counters.size > SWEEP_ABOVE) this.sweep(now);

    const keys = limits.map((l) => `${route}:${l.windowMs}:${address}`);
    for (const key of keys) {
      const counter = this.counters.get(key);
      if (counter && counter.resetAt > now && counter.count >= limitOf(key)) {
        const retryAfterSec = Math.max(
          1,
          Math.ceil((counter.resetAt - now) / 1000),
        );
        http
          .getResponse<Response>()
          .setHeader('Retry-After', String(retryAfterSec));
        throw new HttpException(
          {
            code: 'RATE_LIMITED',
            message: 'Too many requests from this address. Try again later.',
            retryAfterSec,
          },
          HttpStatus.TOO_MANY_REQUESTS,
        );
      }
    }
    // A refused call is not counted: waiting out the window is enough.
    limits.forEach((limit, i) => {
      const counter = this.counters.get(keys[i]);
      if (counter && counter.resetAt > now) counter.count += 1;
      else
        this.counters.set(keys[i], { count: 1, resetAt: now + limit.windowMs });
    });
    return true;

    function limitOf(key: string): number {
      return limits[keys.indexOf(key)].max;
    }
  }

  private sweep(now: number): void {
    for (const [key, counter] of this.counters) {
      if (counter.resetAt <= now) this.counters.delete(key);
    }
  }
}
