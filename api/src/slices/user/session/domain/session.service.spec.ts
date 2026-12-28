import { createHash } from 'crypto';
import {
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SessionService } from './session.service';
import { ISessionGateway, IPruneSessionsBefore } from './session.gateway';
import { ICreateSessionData, ISessionData } from './session.types';
import { sessionHarness } from './__fixtures__/sessions';

const DAY_MS = 86_400_000;

function makeGateway() {
  const rows = new Map<string, ISessionData>();
  let seq = 0;
  const gateway = {
    create: jest.fn(async (data: ICreateSessionData) => {
      const now = new Date();
      const row: ISessionData = {
        id: `session-${++seq}`,
        userId: data.userId,
        secretHash: data.secretHash,
        expiresAt: data.expiresAt,
        absoluteExpiresAt: data.absoluteExpiresAt,
        lastSeenAt: now,
        revokedAt: null,
        userAgent: data.userAgent ?? null,
        surface: data.surface,
        createdAt: now,
        updatedAt: now,
      };
      rows.set(row.id, row);
      return row;
    }),
    findByHash: jest.fn(
      async (secretHash: string) =>
        [...rows.values()].find((r) => r.secretHash === secretHash) ?? null,
    ),
    touch: jest.fn(async (id: string, expiresAt: Date) => {
      const row = rows.get(id)!;
      const next = { ...row, expiresAt, lastSeenAt: new Date() };
      rows.set(id, next);
      return next;
    }),
    revoke: jest.fn(async (id: string) => {
      const row = rows.get(id)!;
      if (!row.revokedAt) rows.set(id, { ...row, revokedAt: new Date() });
    }),
    pruneForUser: jest.fn(
      async (userId: string, before: IPruneSessionsBefore) => {
        let n = 0;
        for (const [id, r] of rows) {
          if (r.userId !== userId) continue;
          if (
            r.absoluteExpiresAt < before.absoluteBefore ||
            (r.revokedAt && r.revokedAt < before.revokedBefore)
          ) {
            rows.delete(id);
            n++;
          }
        }
        return n;
      },
    ),
  };
  return {
    gateway: gateway as unknown as ISessionGateway,
    rows,
    stub: gateway,
  };
}

function makeService(env: Record<string, string> = {}) {
  const { gateway, rows, stub } = makeGateway();
  const config = {
    get: (key: string) => env[key],
  } as unknown as ConfigService;
  return { service: new SessionService(gateway, config), rows, stub };
}

async function codeOf(p: Promise<unknown>): Promise<string | undefined> {
  try {
    await p;
  } catch (err) {
    if (err instanceof UnauthorizedException) {
      return (err.getResponse() as { code?: string }).code;
    }
    throw err;
  }
  return undefined;
}

describe('SessionService — create', () => {
  it('mints an rs_ secret and stores only its sha256', async () => {
    const { service, rows } = makeService();
    const issue = await service.create('user-1', 'admin', 'Mozilla/5.0');

    expect(issue.secret).toMatch(/^rs_[A-Za-z0-9_-]{43}$/);
    const row = rows.get(issue.sessionId)!;
    expect(row.secretHash).toBe(
      createHash('sha256').update(issue.secret).digest('hex'),
    );
    expect(JSON.stringify(row)).not.toContain(issue.secret);
    expect(row.userAgent).toBe('Mozilla/5.0');
  });

  it('applies the configured idle and absolute windows', async () => {
    const { service, rows } = makeService({
      SESSION_IDLE_DAYS: '2',
      SESSION_ABSOLUTE_DAYS: '10',
    });
    const before = Date.now();
    const issue = await service.create('user-1', 'admin');
    const row = rows.get(issue.sessionId)!;

    expect(row.expiresAt.getTime()).toBeGreaterThanOrEqual(
      before + 2 * DAY_MS - 50,
    );
    expect(row.absoluteExpiresAt.getTime()).toBeGreaterThanOrEqual(
      before + 10 * DAY_MS - 50,
    );
    expect(issue.cookieMaxAgeSeconds).toBe(2 * 86_400);
  });

  it('falls back to 7 / 30 days on missing or garbage config', async () => {
    const { service } = makeService({ SESSION_IDLE_DAYS: 'nope' });
    expect(service.config()).toMatchObject({ idleDays: 7, absoluteDays: 30 });
  });
});

describe('SessionService — refresh', () => {
  it('slides expiresAt, touches lastSeenAt and keeps the same row and secret', async () => {
    const { service, rows, stub } = makeService({ SESSION_IDLE_DAYS: '1' });
    const issue = await service.create('user-1', 'admin');
    const original = rows.get(issue.sessionId)!;
    // Pretend the row is half-way through its window.
    rows.set(issue.sessionId, {
      ...original,
      expiresAt: new Date(Date.now() + DAY_MS / 2),
      lastSeenAt: new Date(0),
    });

    const result = await service.refresh(issue.secret, 'admin');

    expect(result.session.id).toBe(issue.sessionId);
    expect(result.session.secretHash).toBe(original.secretHash);
    expect(result.session.expiresAt.getTime()).toBeGreaterThan(
      Date.now() + DAY_MS - 5_000,
    );
    expect(result.session.lastSeenAt.getTime()).toBeGreaterThan(0);
    expect(result.cookieMaxAgeSeconds).toBe(86_400);
    expect(stub.touch).toHaveBeenCalledTimes(1);
  });

  it('answers SESSION_MISSING for an empty secret', async () => {
    const { service } = makeService();
    expect(await codeOf(service.refresh('', 'admin'))).toBe('SESSION_MISSING');
  });

  it('answers SESSION_INVALID for a wrong prefix or an unknown secret', async () => {
    const { service } = makeService();
    expect(await codeOf(service.refresh('rk_not_a_session', 'admin'))).toBe(
      'SESSION_INVALID',
    );
    expect(
      await codeOf(service.refresh('rs_unknownunknownunknown', 'admin')),
    ).toBe('SESSION_INVALID');
  });

  it('answers SESSION_EXPIRED for revoked, idle-expired and absolute-expired rows', async () => {
    const { service, rows } = makeService();

    const revoked = await service.create('user-1', 'admin');
    await service.revoke(revoked.secret, 'admin');
    expect(await codeOf(service.refresh(revoked.secret, 'admin'))).toBe(
      'SESSION_EXPIRED',
    );

    const idle = await service.create('user-1', 'admin');
    rows.set(idle.sessionId, {
      ...rows.get(idle.sessionId)!,
      expiresAt: new Date(Date.now() - 1),
    });
    expect(await codeOf(service.refresh(idle.secret, 'admin'))).toBe(
      'SESSION_EXPIRED',
    );

    const absolute = await service.create('user-1', 'admin');
    rows.set(absolute.sessionId, {
      ...rows.get(absolute.sessionId)!,
      absoluteExpiresAt: new Date(Date.now() - 1),
    });
    expect(await codeOf(service.refresh(absolute.secret, 'admin'))).toBe(
      'SESSION_EXPIRED',
    );
  });
});

describe('SessionService — revoke and prune', () => {
  it('ends one session by its id: refused from then on, its listeners told, the others untouched', async () => {
    const { service } = makeService();
    const raced = await service.create('user-1', 'admin');
    const other = await service.create('user-1', 'admin');
    const heard: string[][] = [];
    service.onEnded((ids) => heard.push([...ids]));

    await service.end(raced.sessionId);

    expect(service.isEnded(raced.sessionId)).toBe(true);
    expect(service.isEnded(other.sessionId)).toBe(false);
    expect(heard).toEqual([[raced.sessionId]]);
    expect(await codeOf(service.refresh(raced.secret, 'admin'))).toBe(
      'SESSION_EXPIRED',
    );
  });

  it('revokes once and reports false afterwards or for unknown secrets', async () => {
    const { service } = makeService();
    const issue = await service.create('user-1', 'admin');

    expect(await service.revoke(issue.secret, 'admin')).toBe(true);
    expect(await service.revoke(issue.secret, 'admin')).toBe(false);
    expect(await service.revoke('', 'admin')).toBe(false);
    expect(await service.revoke('rs_nope', 'admin')).toBe(false);
  });

  it('prunes only rows past their absolute deadline or revoked more than 30 days ago', async () => {
    const { service, rows } = makeService();
    const live = await service.create('user-1', 'admin');
    const old = await service.create('user-1', 'admin');
    const recentlyRevoked = await service.create('user-1', 'admin');
    const longRevoked = await service.create('user-1', 'admin');
    const otherUser = await service.create('user-2', 'admin');

    rows.set(old.sessionId, {
      ...rows.get(old.sessionId)!,
      absoluteExpiresAt: new Date(Date.now() - 1),
    });
    rows.set(recentlyRevoked.sessionId, {
      ...rows.get(recentlyRevoked.sessionId)!,
      revokedAt: new Date(Date.now() - DAY_MS),
    });
    rows.set(longRevoked.sessionId, {
      ...rows.get(longRevoked.sessionId)!,
      revokedAt: new Date(Date.now() - 40 * DAY_MS),
    });
    rows.set(otherUser.sessionId, {
      ...rows.get(otherUser.sessionId)!,
      absoluteExpiresAt: new Date(Date.now() - 1),
    });

    expect(await service.pruneForUser('user-1')).toBe(2);
    expect(rows.has(live.sessionId)).toBe(true);
    expect(rows.has(recentlyRevoked.sessionId)).toBe(true);
    expect(rows.has(old.sessionId)).toBe(false);
    expect(rows.has(longRevoked.sessionId)).toBe(false);
    expect(rows.has(otherUser.sessionId)).toBe(true);
  });
});

describe('SessionService — cookie options', () => {
  it('is httpOnly, lax, scoped to /auth and honours SESSION_COOKIE_SECURE', () => {
    const { service } = makeService({ SESSION_COOKIE_SECURE: 'false' });
    expect(service.cookieOptions(60)).toEqual({
      httpOnly: true,
      sameSite: 'lax',
      path: '/auth',
      secure: false,
      maxAge: 60_000,
    });
    expect(service.clearCookieOptions().maxAge).toBe(0);

    const secure = makeService().service;
    expect(secure.cookieOptions(1).secure).toBe(true);
  });
});

/**
 * CLEAN-236. A sign-in belongs to the console it was made in. Both consoles
 * call one API host, so a console is told apart by what it says it is and by
 * what the session row says it was made in; the second is the one that
 * decides.
 */
describe('SessionService — a sign-in belongs to its console', () => {
  it('records the console the sign-in was made in', async () => {
    const { service, rows } = makeService();

    await service.create('user-1', 'app');
    await service.create('user-1', 'admin');

    expect([...rows.values()].map((r) => r.surface)).toEqual(['app', 'admin']);
  });

  it('is renewed by its own console, and is an invalid session to the other', async () => {
    const { service } = makeService();
    const admin = await service.create('user-owner', 'admin');
    const app = await service.create('user-user', 'app');

    expect((await service.refresh(admin.secret, 'admin')).session.userId).toBe(
      'user-owner',
    );
    expect((await service.refresh(app.secret, 'app')).session.userId).toBe(
      'user-user',
    );
    // The secret of one console presented by the other: what a shared
    // cookie used to make happen by itself.
    expect(await codeOf(service.refresh(admin.secret, 'app'))).toBe(
      'SESSION_INVALID',
    );
    expect(await codeOf(service.refresh(app.secret, 'admin'))).toBe(
      'SESSION_INVALID',
    );
  });

  it('a refusal for the wrong console does not slide the session', async () => {
    const { service, stub } = makeService();
    const admin = await service.create('user-owner', 'admin');

    await codeOf(service.refresh(admin.secret, 'app'));

    expect(stub.touch).not.toHaveBeenCalled();
  });

  it('is signed out by its own console only', async () => {
    const { service } = makeService();
    const admin = await service.create('user-owner', 'admin');

    expect(await service.revoke(admin.secret, 'app')).toBe(false);
    expect(
      (await service.refresh(admin.secret, 'admin')).session.id,
    ).toBeDefined();

    expect(await service.revoke(admin.secret, 'admin')).toBe(true);
    expect(await codeOf(service.refresh(admin.secret, 'admin'))).toBe(
      'SESSION_EXPIRED',
    );
  });

  it('a session from before the console was recorded is renewable by neither', async () => {
    const { service, rows } = makeService();
    const old = await service.create('user-1', 'admin');
    for (const [id, row] of rows) rows.set(id, { ...row, surface: null });

    for (const surface of ['admin', 'app'] as const) {
      expect(await codeOf(service.refresh(old.secret, surface))).toBe(
        'SESSION_INVALID',
      );
      expect(await service.revoke(old.secret, surface)).toBe(false);
    }
  });

  it('a sign-in no console made is renewable by neither, and signs nobody out', async () => {
    const { service, rows } = makeService();
    const script = await service.create('user-1', null);

    expect([...rows.values()][0].surface).toBeNull();
    for (const surface of ['admin', 'app'] as const) {
      expect(await codeOf(service.refresh(script.secret, surface))).toBe(
        'SESSION_INVALID',
      );
      expect(await service.revoke(script.secret, surface)).toBe(false);
    }
  });
});

/**
 * RANCH-79 (A7, FR-036). A password change, a disabling, a change of role
 * and a deletion end the account's sessions, and an ended session is known
 * at once: nobody waits for its access token to run out.
 */
describe('SessionService — ending every session of an account (RANCH-79)', () => {
  it('ends every live session of the account and says how many', async () => {
    const { service, open, live } = sessionHarness();
    const first = await open('user-1', 'admin');
    const second = await open('user-1', 'app');
    const script = await open('user-1', null);

    expect(await service.revokeAllForUser('user-1')).toBe(3);

    expect([first, second, script].map(live)).toEqual([false, false, false]);
  });

  it('keeps the named session and ends the others', async () => {
    const { service, open, liveOf } = sessionHarness();
    const kept = await open('user-1');
    await open('user-1');
    await open('user-1', 'app');

    expect(await service.revokeAllForUser('user-1', kept)).toBe(2);

    expect(liveOf('user-1')).toEqual([kept]);
  });

  it("leaves another account's sessions alone", async () => {
    const { service, open, liveOf } = sessionHarness();
    await open('user-1');
    const foreign = await open('user-2');

    await service.revokeAllForUser('user-1');

    expect(liveOf('user-2')).toEqual([foreign]);
  });

  it('an ended session cannot be renewed', async () => {
    const { service } = sessionHarness();
    const issue = await service.create('user-1', 'admin');

    await service.revokeAllForUser('user-1');

    expect(await codeOf(service.refresh(issue.secret, 'admin'))).toBe(
      'SESSION_EXPIRED',
    );
  });
});

describe('SessionService — what a change to an account ends (RANCH-79, FR-036)', () => {
  async function twoSessions() {
    const harness = sessionHarness();
    const here = await harness.open('user-ada');
    const elsewhere = await harness.open('user-ada', 'app');
    const bystander = await harness.open('user-bob');
    return { ...harness, here, elsewhere, bystander };
  }

  it('a password the person set themselves ends every session but the one they did it in', async () => {
    const { service, liveOf, here } = await twoSessions();

    const ended = await service.endAfterAccountChange({
      userId: 'user-ada',
      password: true,
      by: { userId: 'user-ada', sessionId: here },
    });

    expect(ended).toBe(1);
    expect(liveOf('user-ada')).toEqual([here]);
  });

  it('a password somebody else set ends all of them, and not the sessions of whoever set it', async () => {
    const { service, liveOf, bystander } = await twoSessions();

    const ended = await service.endAfterAccountChange({
      userId: 'user-ada',
      password: true,
      by: { userId: 'user-bob', sessionId: bystander },
    });

    expect(ended).toBe(2);
    expect(liveOf('user-ada')).toEqual([]);
    expect(liveOf('user-bob')).toEqual([bystander]);
  });

  it('a password set with nobody named (an agent acting for itself) ends all of them', async () => {
    const { service, liveOf } = await twoSessions();

    await service.endAfterAccountChange({ userId: 'user-ada', password: true });

    expect(liveOf('user-ada')).toEqual([]);
  });

  it('a password the person set themselves from no known session ends all of them', async () => {
    const { service, liveOf } = await twoSessions();

    await service.endAfterAccountChange({
      userId: 'user-ada',
      password: true,
      by: { userId: 'user-ada' },
    });

    expect(liveOf('user-ada')).toEqual([]);
  });

  // RANCH-121: a person's client keys are a credential that outlives a
  // session, so what ends the sessions for good ends them too.
  it.each([
    ['a new password', { password: true }],
    ['disabling', { disabled: true }],
    ['a deletion', { removed: true }],
  ])(
    '%s ends the account’s standing credentials, and waits for it',
    async (_what, change) => {
      const { service } = await twoSessions();
      const ended: string[] = [];
      service.onStandingCredentialsEnded(async (userId) => {
        await Promise.resolve();
        ended.push(userId);
      });

      await service.endAfterAccountChange({ userId: 'user-ada', ...change });

      expect(ended).toEqual(['user-ada']);
    },
  );

  it('a new password ends them also when the person set it themselves', async () => {
    // The session it was typed in is kept; a key is never that session.
    const { service, here } = await twoSessions();
    const ended: string[] = [];
    service.onStandingCredentialsEnded((userId) => {
      ended.push(userId);
      return Promise.resolve();
    });

    await service.endAfterAccountChange({
      userId: 'user-ada',
      password: true,
      by: { userId: 'user-ada', sessionId: here },
    });

    expect(ended).toEqual(['user-ada']);
  });

  it('a change of role alone leaves them: they read the role at each use', async () => {
    const { service } = await twoSessions();
    const ended: string[] = [];
    service.onStandingCredentialsEnded((userId) => {
      ended.push(userId);
      return Promise.resolve();
    });

    await service.endAfterAccountChange({ userId: 'user-ada', role: true });

    expect(ended).toEqual([]);
  });

  it('ends the sessions first, so an open session cannot make a key behind the removal', async () => {
    const { service, liveOf } = await twoSessions();
    let liveWhenCredentialsEnded: unknown;
    service.onStandingCredentialsEnded(() => {
      liveWhenCredentialsEnded = liveOf('user-ada');
      return Promise.resolve();
    });

    await service.endAfterAccountChange({ userId: 'user-ada', disabled: true });

    expect(liveWhenCredentialsEnded).toEqual([]);
  });

  it('still ends the sessions when the credentials could not be ended', async () => {
    const { service, liveOf } = await twoSessions();
    service.onStandingCredentialsEnded(() =>
      Promise.reject(new Error('database is away')),
    );

    await expect(
      service.endAfterAccountChange({ userId: 'user-ada', disabled: true }),
    ).rejects.toThrow('database is away');
    expect(liveOf('user-ada')).toEqual([]);
  });

  it('fails the call when they could not be ended', async () => {
    const { service } = await twoSessions();
    service.onStandingCredentialsEnded(() =>
      Promise.reject(new Error('database is away')),
    );

    await expect(
      service.endAfterAccountChange({ userId: 'user-ada', password: true }),
    ).rejects.toThrow('database is away');
  });

  it.each([
    ['disabling', { disabled: true }],
    ['a change of role', { role: true }],
    ['a deletion', { removed: true }],
  ])('%s ends all of them, whoever did it', async (_what, change) => {
    const { service, liveOf, here, bystander } = await twoSessions();

    const ended = await service.endAfterAccountChange({
      userId: 'user-ada',
      ...change,
      // Even with a password set in the same change, from the person's own
      // session: a disabled account keeps none.
      password: true,
      by: { userId: 'user-ada', sessionId: here },
    });

    expect(ended).toBe(2);
    expect(liveOf('user-ada')).toEqual([]);
    expect(liveOf('user-bob')).toEqual([bystander]);
  });

  it('a change of name or email ends nothing', async () => {
    const { service, liveOf, here, elsewhere } = await twoSessions();

    const ended = await service.endAfterAccountChange({
      userId: 'user-ada',
      by: { userId: 'user-bob' },
    });

    expect(ended).toBe(0);
    expect(liveOf('user-ada')).toEqual([here, elsewhere]);
  });
});

describe('SessionService — an ended session is known at once (RANCH-79)', () => {
  const MINUTE_MS = 60_000;

  it('knows the session a person signed out of', async () => {
    const { service } = sessionHarness();
    const issue = await service.create('user-1', 'admin');
    expect(service.isEnded(issue.sessionId)).toBe(false);

    await service.revoke(issue.secret, 'admin');

    expect(service.isEnded(issue.sessionId)).toBe(true);
  });

  it('knows the sessions a change to the account ended, and not the one that was kept', async () => {
    const { service, open } = sessionHarness();
    const kept = await open('user-1');
    const other = await open('user-1');

    await service.revokeAllForUser('user-1', kept);

    expect(service.isEnded(other)).toBe(true);
    expect(service.isEnded(kept)).toBe(false);
  });

  it('tells whoever listens which sessions ended, until they stop listening', async () => {
    const { service, open } = sessionHarness();
    const first = await open('user-1');
    const second = await open('user-1');
    const heard: string[][] = [];
    const stop = service.onEnded((ids) => heard.push([...ids]));

    await service.revokeAllForUser('user-1');
    stop();
    await open('user-1');
    await service.revokeAllForUser('user-1');

    expect(heard).toHaveLength(1);
    expect([...heard[0]].sort()).toEqual([first, second].sort());
  });

  it('tells nobody when nothing ended', async () => {
    const { service } = sessionHarness();
    const heard: string[][] = [];
    service.onEnded((ids) => heard.push([...ids]));

    await service.revokeAllForUser('user-nobody');

    expect(heard).toEqual([]);
  });

  it('a listener that throws does not keep the others from hearing', async () => {
    const { service, open } = sessionHarness();
    const session = await open('user-1');
    const heard: string[][] = [];
    service.onEnded(() => {
      throw new Error('socket layer down');
    });
    service.onEnded((ids) => heard.push([...ids]));

    await expect(service.revokeAllForUser('user-1')).resolves.toBe(1);

    expect(heard).toEqual([[session]]);
  });

  it('remembers for 15 minutes and a minute for clocks by default', async () => {
    const { service, open } = sessionHarness();
    const session = await open('user-1');
    const endedAt = Date.now();

    await service.revokeAllForUser('user-1');

    expect(service.isEnded(session, endedAt + 15 * MINUTE_MS)).toBe(true);
    expect(service.isEnded(session, endedAt + 17 * MINUTE_MS)).toBe(false);
  });

  it('remembers for 7 days where JWT_EXPIRES_IN is 7 days, not for 15 minutes', async () => {
    const { service, open } = sessionHarness({ JWT_EXPIRES_IN: '7d' });
    const session = await open('user-1');
    const endedAt = Date.now();

    await service.revokeAllForUser('user-1');

    expect(service.isEnded(session, endedAt + 6 * DAY_MS)).toBe(true);
    expect(service.isEnded(session, endedAt + 7 * DAY_MS)).toBe(true);
    expect(service.isEnded(session, endedAt + 7 * DAY_MS + 2 * MINUTE_MS)).toBe(
      false,
    );
  });

  it('remembers for 30 days when JWT_EXPIRES_IN cannot be read: too long, never too short', async () => {
    const { service, open } = sessionHarness({ JWT_EXPIRES_IN: 'soon' });
    const session = await open('user-1');
    const endedAt = Date.now();

    await service.revokeAllForUser('user-1');

    expect(service.isEnded(session, endedAt + 29 * DAY_MS)).toBe(true);
  });
});

/** A second service over the same rows: the process that starts next. */
function restarted(
  gateway: ISessionGateway,
  env: Record<string, string> = {},
): SessionService {
  return new SessionService(gateway, {
    get: (key: string) => env[key],
  } as unknown as ConfigService);
}

describe('SessionService — after a restart (RANCH-79)', () => {
  it('knows again the sessions ended before it, from their rows', async () => {
    const env = { JWT_EXPIRES_IN: '7d' };
    const { service, gateway, rows, open } = sessionHarness(env);
    const session = await open('user-1');
    await service.revokeAllForUser('user-1');
    const threeDaysAgo = new Date(Date.now() - 3 * DAY_MS);
    rows.set(session, { ...rows.get(session)!, revokedAt: threeDaysAgo });

    const next = restarted(gateway, env);
    expect(next.isEnded(session)).toBe(false);
    await next.onApplicationBootstrap();

    expect(next.isEnded(session)).toBe(true);
    // Counted from when the session ended, not from the restart.
    expect(next.isEnded(session, threeDaysAgo.getTime() + 8 * DAY_MS)).toBe(
      false,
    );
  });

  it('does not read back a session whose every token has expired by itself', async () => {
    const { service, gateway, rows, open } = sessionHarness();
    const session = await open('user-1');
    await service.revokeAllForUser('user-1');
    rows.set(session, {
      ...rows.get(session)!,
      revokedAt: new Date(Date.now() - 3_600_000),
    });

    const next = restarted(gateway);
    await next.onApplicationBootstrap();

    expect(next.isEnded(session)).toBe(false);
  });

  it('answers from memory once it has read them: no row is looked at per request', async () => {
    const { service, gateway, open } = sessionHarness();
    const ended = await open('user-1');
    const live = await open('user-2');
    await service.revokeAllForUser('user-1');
    const byId = jest.spyOn(gateway, 'findById');

    const next = restarted(gateway);
    expect(next.endedKnown).toBe(false);
    await next.onApplicationBootstrap();

    expect(next.endedKnown).toBe(true);
    expect(await next.wasEnded(ended)).toBe(true);
    expect(await next.wasEnded(live)).toBe(false);
    expect(byId).not.toHaveBeenCalled();
  });
});

/**
 * RANCH-79 (A7), failing closed. The read of the sessions ended before this
 * start can fail, and the start goes on: a process that refused to start
 * over it would take everybody down for the sake of a few tokens. Until the
 * read succeeds the memory is not the whole truth, so it is not asked alone:
 * a token that names a session is checked against that session's own row,
 * one read by id per request, and the read is tried again in the background.
 */
describe('SessionService — the ended sessions could not be read at start (RANCH-79)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  /**
   * The process that starts next over rows where user-ada's session was
   * ended and user-bob's is live. Its first `failures` reads of the ended
   * sessions throw.
   */
  async function startedBlind(failures = 1, rowsReadable = true) {
    const before = sessionHarness();
    const ended = await before.open('user-ada');
    const live = await before.open('user-bob');
    await before.service.revokeAllForUser('user-ada');
    const reads = { ended: 0, byId: 0 };
    let left = failures;
    const gateway = {
      ...before.gateway,
      findRevokedSince: (since: Date) => {
        reads.ended++;
        return left-- > 0
          ? Promise.reject(new Error('database is down'))
          : before.gateway.findRevokedSince(since);
      },
      findById: (id: string) => {
        reads.byId++;
        return rowsReadable
          ? before.gateway.findById(id)
          : Promise.reject(new Error('database is down'));
      },
    } as unknown as ISessionGateway;
    const service = restarted(gateway);
    await service.onApplicationBootstrap();
    return { service, ended, live, reads };
  }

  it('starts all the same, and knows that it does not know', async () => {
    const { service, ended } = await startedBlind();

    expect(service.endedKnown).toBe(false);
    // The memory alone would let the ended session in.
    expect(service.isEnded(ended)).toBe(false);
  });

  it('refuses an ended session meanwhile, by the mark on its own row', async () => {
    const { service, ended, reads } = await startedBlind();

    expect(await service.wasEnded(ended)).toBe(true);
    expect(reads.byId).toBe(1);
  });

  it('lets a live session through meanwhile, at one read of its row each time it is asked', async () => {
    const { service, live, reads } = await startedBlind();

    expect(await service.wasEnded(live)).toBe(false);
    expect(await service.wasEnded(live)).toBe(false);
    expect(reads.byId).toBe(2);
  });

  it('does not let in a session that has no row at all', async () => {
    const { service } = await startedBlind();

    expect(await service.wasEnded('session-never')).toBe(true);
  });

  it('knows a session ended meanwhile from memory, without a read', async () => {
    const { service, live, reads } = await startedBlind();

    await service.revokeAllForUser('user-bob');

    expect(await service.wasEnded(live)).toBe(true);
    expect(reads.byId).toBe(0);
  });

  it('refuses with 503 and "try again" while even the row cannot be read, and not as an ended session', async () => {
    const { service, live } = await startedBlind(1, false);

    const err = await service.wasEnded(live).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ServiceUnavailableException);
    expect((err as ServiceUnavailableException).getResponse()).toEqual({
      code: 'SESSION_CHECK_UNAVAILABLE',
      message:
        'Whether this session is still open could not be checked. Try again in a moment.',
    });
  });

  it('reads them again in the background, and from then on memory answers again', async () => {
    const { service, ended, live, reads } = await startedBlind();
    expect(reads).toEqual({ ended: 1, byId: 0 });

    await jest.advanceTimersByTimeAsync(1_000);

    expect(reads.ended).toBe(2);
    expect(service.endedKnown).toBe(true);
    expect(service.isEnded(ended)).toBe(true);
    expect(await service.wasEnded(ended)).toBe(true);
    expect(await service.wasEnded(live)).toBe(false);
    expect(reads.byId).toBe(0);
  });

  it('keeps trying until the read succeeds, further apart each time, then stops', async () => {
    const { service, reads } = await startedBlind(3);

    await jest.advanceTimersByTimeAsync(1_000);
    expect([reads.ended, service.endedKnown]).toEqual([2, false]);
    await jest.advanceTimersByTimeAsync(2_000);
    expect([reads.ended, service.endedKnown]).toEqual([3, false]);
    await jest.advanceTimersByTimeAsync(4_000);
    expect([reads.ended, service.endedKnown]).toEqual([4, true]);

    await jest.advanceTimersByTimeAsync(600_000);
    expect(reads.ended).toBe(4);
  });

  it('waits no longer than half a minute between two tries', async () => {
    const { reads } = await startedBlind(1_000);

    // 1 + 2 + 4 + 8 + 16 s, then every 30 s.
    await jest.advanceTimersByTimeAsync(31_000);
    const afterBackoff = reads.ended;
    await jest.advanceTimersByTimeAsync(90_000);

    expect(afterBackoff).toBe(6);
    expect(reads.ended).toBe(9);
  });

  it('stops trying when the API stops', async () => {
    const { service, reads } = await startedBlind(1_000);

    service.onModuleDestroy();
    await jest.advanceTimersByTimeAsync(600_000);

    expect(reads.ended).toBe(1);
  });
});
