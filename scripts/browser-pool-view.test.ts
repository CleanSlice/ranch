import { describe, expect, test } from 'bun:test';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import {
  createDisplay,
  verifyViewToken,
} from '../k8s/browser-pool-image/view-rule.mjs';

/**
 * RANCH-79, A10 (interim). The pool image has one display, and its proxy is
 * the door to it. A view link is honoured only while its session is the one
 * on the display: the session that took it last, as the API marks every
 * link (`ord`). The rule is a module with no dependencies so that it can be
 * checked here; the proxy around it needs a running image
 * (`k8s/browser-pool-image/verify-vnc.mjs`).
 */
const SECRET = 'a-signing-secret-for-this-test-only';
const root = resolve(import.meta.dir, '..');
const image = (name: string) =>
  readFileSync(join(root, 'k8s/browser-pool-image', name), 'utf8');

const b64 = (value: string | Buffer) => Buffer.from(value).toString('base64url');
function sign(payload: Record<string, unknown>, secret = SECRET, alg = 'HS256') {
  const head = b64(JSON.stringify({ alg, typ: 'JWT' }));
  const body = b64(JSON.stringify(payload));
  const sig = b64(
    crypto.createHmac('sha256', secret).update(`${head}.${body}`).digest(),
  );
  return `${head}.${body}.${sig}`;
}

const NOW = 1_800_000_000_000;
const link = (sid: string, more: Record<string, unknown> = {}) => ({
  sub: 'person-1',
  sid,
  scope: 'browser:vnc',
  iat: NOW / 1000,
  exp: NOW / 1000 + 900,
  ...more,
});

describe('a view link, as the proxy reads it', () => {
  test('a link the API signed is read', () => {
    const payload = verifyViewToken(sign(link('s-1', { ord: 5 })), SECRET, NOW);
    expect(payload?.sid).toBe('s-1');
  });

  test('another secret, another scope, no session, an expired link: none is read', () => {
    const refused = [
      sign(link('s-1'), 'another-secret'),
      sign(link('s-1', { scope: 'chat' })),
      sign(link('')),
      sign(link('s-1', { exp: NOW / 1000 - 1 })),
      sign(link('s-1'), SECRET, 'none'),
      'not-a-token',
    ];
    for (const token of refused) {
      expect(verifyViewToken(token, SECRET, NOW)).toBeNull();
    }
  });
});

describe('the display: the session that took it last', () => {
  test('the first session is let in, and again with a later link of its own', () => {
    const display = createDisplay();
    expect(display.admit(link('s-1', { ord: 10 })).ok).toBe(true);
    expect(display.admit(link('s-1', { ord: 10 })).ok).toBe(true);
  });

  test('a link of a session that held the display earlier is turned away', () => {
    const display = createDisplay();
    display.admit(link('s-2', { ord: 20 }));

    const answer = display.admit(link('s-1', { ord: 10 }));

    expect(answer.ok).toBe(false);
    expect(answer.status).toBe(409);
    expect(answer.text).toContain('new link');
    // The current session is still let in.
    expect(display.admit(link('s-2', { ord: 20 })).ok).toBe(true);
  });

  test('when a later session takes the display, the earlier one’s open views are closed', () => {
    const display = createDisplay();
    const closed: string[] = [];
    const first = link('s-1', { ord: 10 });
    display.admit(first);
    display.attach(first, (why: string) => closed.push(`s-1: ${why}`), NOW);

    const second = link('s-2', { ord: 20 });
    expect(display.admit(second).ok).toBe(true);
    display.attach(second, (why: string) => closed.push(`s-2: ${why}`), NOW);

    expect(closed).toEqual(['s-1: another session took the display']);
  });

  test('a view is closed when its link expires, and not before', () => {
    const timers: Array<{ ms: number; run: () => void }> = [];
    const display = createDisplay({
      setTimer: (run: () => void, ms: number) => timers.push({ ms, run }),
      clearTimer: () => undefined,
    });
    const closed: string[] = [];
    const payload = link('s-1', { ord: 10 });
    display.admit(payload);

    display.attach(payload, (why: string) => closed.push(why), NOW + 60_000);

    expect(closed).toEqual([]);
    expect(timers.map((t) => t.ms)).toEqual([840_000]);
    timers[0].run();
    expect(closed).toEqual(['the link expired']);
  });

  test('a view that was closed by its viewer is forgotten', () => {
    const display = createDisplay();
    const closed: string[] = [];
    const first = link('s-1', { ord: 10 });
    display.admit(first);
    const detach = display.attach(first, (why: string) => closed.push(why), NOW);
    detach();

    display.admit(link('s-2', { ord: 20 }));

    expect(closed).toEqual([]);
  });

  test('a link from an API before this rule has no mark: the one issued last wins', () => {
    const display = createDisplay();
    display.admit(link('s-1', { iat: NOW / 1000 }));

    expect(display.admit(link('s-2', { iat: NOW / 1000 + 30 })).ok).toBe(true);
    expect(display.admit(link('s-1', { iat: NOW / 1000 })).ok).toBe(false);
    // And a single session, which is every installation's common case,
    // is let in as before.
    expect(display.admit(link('s-2', { iat: NOW / 1000 + 60 })).ok).toBe(true);
  });
});

describe('the image, as it is built and started', () => {
  test('the proxy asks the rule on the page and on the socket, and names the session on both', () => {
    const proxy = image('auth-proxy.mjs');
    expect(proxy).toContain("from './view-rule.mjs'");
    expect(proxy.match(/display\.admit\(/g)?.length).toBe(2);
    expect(proxy).toContain('display.attach(');
    // The page refuses a link whose `id` is missing or not its session's.
    expect(proxy).toContain('payload.sid !== sid');
  });

  test('the rule is copied into the image beside the proxy', () => {
    expect(image('Dockerfile')).toMatch(/COPY auth-proxy\.mjs view-rule\.mjs \.\//);
  });

  test('the display is reachable through the proxy only: VNC and its bridge listen on the pod itself', () => {
    const start = image('start.sh');
    expect(start).toMatch(/x11vnc [^\n]*-localhost/);
    expect(start).toMatch(/"127\.0\.0\.1:\$\{WEBSOCKIFY_PORT:-6080\}"/);
  });
});
