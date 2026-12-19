import {
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { JwtAuthGuard } from './jwtAuth.guard';
import type { IAuthTokenPayload } from '../domain/auth.types';
import { SessionService } from '#/user/session/domain/session.service';
import type { ISessionGateway } from '#/user/session/domain/session.gateway';
import {
  noSessionsEnded,
  sessionHarness,
} from '#/user/session/domain/__fixtures__/sessions';

/**
 * The guard's 401 body is a contract with both consoles: `TOKEN_EXPIRED`
 * means "renew and retry", `TOKEN_INVALID` means "renew once, then end the
 * session", `TOKEN_MISSING` means "you are logged out". Pin each one.
 */

function makeGuard(
  verify: (token: string) => IAuthTokenPayload = () => ({
    sub: 'user-1',
    email: 'u@example.com',
    roles: ['User'] as IAuthTokenPayload['roles'],
  }),
  isPublic = false,
  sessions: SessionService = noSessionsEnded(),
) {
  const jwt = {
    verify,
    decode: () => ({ sub: 'user-1' }),
  } as unknown as JwtService;
  const reflector = {
    getAllAndOverride: () => isPublic,
  } as unknown as Reflector;
  return new JwtAuthGuard(jwt, reflector, sessions);
}

function makeContext(headers: Record<string, string | undefined>) {
  const req = { headers, method: 'GET', url: '/auth/me' } as unknown as {
    headers: Record<string, string | undefined>;
    user?: IAuthTokenPayload;
  };
  const context = {
    switchToHttp: () => ({ getRequest: () => req }),
    getHandler: () => undefined,
    getClass: () => undefined,
  } as unknown as ExecutionContext;
  return { context, req };
}

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (err) {
    if (err instanceof UnauthorizedException) {
      return (err.getResponse() as { code?: string }).code;
    }
    throw err;
  }
  return undefined;
}

describe('JwtAuthGuard', () => {
  it('lets a valid bearer through and stores the payload on req.user', () => {
    const guard = makeGuard();
    const { context, req } = makeContext({ authorization: 'Bearer good' });

    expect(guard.canActivate(context)).toBe(true);
    expect(req.user?.sub).toBe('user-1');
  });

  it('answers TOKEN_MISSING for no header or a non-bearer scheme', () => {
    const guard = makeGuard();
    expect(codeOf(() => guard.canActivate(makeContext({}).context))).toBe(
      'TOKEN_MISSING',
    );
    expect(
      codeOf(() =>
        guard.canActivate(makeContext({ authorization: 'Basic abc' }).context),
      ),
    ).toBe('TOKEN_MISSING');
  });

  it('answers TOKEN_EXPIRED when verification fails with TokenExpiredError', () => {
    const guard = makeGuard(() => {
      throw Object.assign(new Error('jwt expired'), {
        name: 'TokenExpiredError',
      });
    });
    const { context } = makeContext({ authorization: 'Bearer stale' });
    expect(codeOf(() => guard.canActivate(context))).toBe('TOKEN_EXPIRED');
  });

  it('answers TOKEN_INVALID for any other verification failure', () => {
    const guard = makeGuard(() => {
      throw Object.assign(new Error('invalid signature'), {
        name: 'JsonWebTokenError',
      });
    });
    const { context } = makeContext({ authorization: 'Bearer forged' });
    expect(codeOf(() => guard.canActivate(context))).toBe('TOKEN_INVALID');
  });

  it('keeps a human message next to the code', () => {
    const guard = makeGuard();
    try {
      guard.canActivate(makeContext({}).context);
      fail('expected a throw');
    } catch (err) {
      expect((err as UnauthorizedException).getResponse()).toMatchObject({
        code: 'TOKEN_MISSING',
        message: 'Missing access token',
      });
    }
  });

  it('bypasses the check for @Public() routes', () => {
    const guard = makeGuard(() => {
      throw new Error('should not verify');
    }, true);
    expect(guard.canActivate(makeContext({}).context)).toBe(true);
  });
});

describe('JwtAuthGuard — embed tokens (CLEAN-175)', () => {
  // An embed token is signed with the same secret as a console login, so the
  // signature alone proves nothing about WHERE it may be used. The typ claim
  // does: the platform surface refuses it, the chat surface (which verifies
  // tokens itself) keeps accepting it.
  it('refuses a verified embed token as TOKEN_INVALID and leaves req.user unset', () => {
    const guard = makeGuard(() => ({
      sub: 'wslid-A1234567',
      email: '',
      roles: [] as IAuthTokenPayload['roles'],
      typ: 'embed',
    }));
    const { context, req } = makeContext({ authorization: 'Bearer embed' });

    expect(codeOf(() => guard.canActivate(context))).toBe('TOKEN_INVALID');
    expect(req.user).toBeUndefined();
  });

  it('refuses an admin embed token too: roles do not widen where it may be used', () => {
    const guard = makeGuard(() => ({
      sub: 'kiosk',
      email: '',
      roles: ['Owner'] as IAuthTokenPayload['roles'],
      typ: 'embed',
    }));
    const { context, req } = makeContext({ authorization: 'Bearer embed' });

    expect(codeOf(() => guard.canActivate(context))).toBe('TOKEN_INVALID');
    expect(req.user).toBeUndefined();
  });

  it('keeps passing a token without the claim exactly as before', () => {
    const guard = makeGuard();
    const { context, req } = makeContext({ authorization: 'Bearer good' });

    expect(guard.canActivate(context)).toBe(true);
    expect(req.user?.sub).toBe('user-1');
  });
});

describe('JwtAuthGuard — acting tokens (CLEAN-232)', () => {
  // An acting token says "this tool call is made for that person". It rides
  // in the call's _meta next to the agent's own bearer. Signed with the same
  // secret as a console login, so here too the typ claim decides where it
  // may be used: nowhere as a bearer. An agent that holds one must not be
  // able to call the API as the person it is answering.
  it('refuses a verified acting token as TOKEN_INVALID and leaves req.user unset', () => {
    const guard = makeGuard(() => ({
      sub: 'user-owner',
      email: '',
      roles: [] as IAuthTokenPayload['roles'],
      sid: 'session-1',
      typ: 'acting',
      aud: 'agent:ranch',
    }));
    const { context, req } = makeContext({ authorization: 'Bearer acting' });

    expect(codeOf(() => guard.canActivate(context))).toBe('TOKEN_INVALID');
    expect(req.user).toBeUndefined();
  });

  it('refuses one that claims roles too: nothing in it widens where it may be used', () => {
    const guard = makeGuard(() => ({
      sub: 'user-owner',
      email: '',
      roles: ['Owner'] as IAuthTokenPayload['roles'],
      sid: 'session-1',
      typ: 'acting',
      aud: 'agent:ranch',
    }));
    const { context, req } = makeContext({ authorization: 'Bearer acting' });

    expect(codeOf(() => guard.canActivate(context))).toBe('TOKEN_INVALID');
    expect(req.user).toBeUndefined();
  });
});

/**
 * RANCH-79 (A7, FR-036). The guard looks nothing up, so a token used to
 * outlive the session it belonged to: after a password change, a disabling
 * or a sign-out it kept opening the API until it ran out, 15 minutes later
 * by default and 7 days later on one installation.
 */
describe('JwtAuthGuard — a token of an ended session (RANCH-79)', () => {
  const tokenOf = (sub: string, sid: string) => (): IAuthTokenPayload => ({
    sub,
    email: 'ada@example.com',
    roles: ['Admin'] as IAuthTokenPayload['roles'],
    sid,
  });

  function refusalOf(fn: () => unknown): { code?: string; message?: string } {
    try {
      fn();
    } catch (err) {
      if (err instanceof UnauthorizedException) {
        return err.getResponse() as { code?: string; message?: string };
      }
      throw err;
    }
    return {};
  }

  it('is refused at once, in the words of what happened and with the code a console renews on', async () => {
    const { service, open } = sessionHarness();
    const session = await open('user-ada');
    const guard = makeGuard(tokenOf('user-ada', session), false, service);
    const { context, req } = makeContext({ authorization: 'Bearer good' });
    expect(guard.canActivate(context)).toBe(true);

    await service.revokeAllForUser('user-ada');
    delete req.user;

    expect(refusalOf(() => guard.canActivate(context))).toEqual({
      code: 'TOKEN_INVALID',
      message: 'This session has ended. Sign in again.',
    });
    expect(req.user).toBeUndefined();
  });

  it('is refused after a sign-out too', async () => {
    const { service } = sessionHarness();
    const issue = await service.create('user-ada', 'admin');
    const guard = makeGuard(
      tokenOf('user-ada', issue.sessionId),
      false,
      service,
    );
    const { context } = makeContext({ authorization: 'Bearer good' });

    await service.revoke(issue.secret, 'admin');

    expect(codeOf(() => guard.canActivate(context))).toBe('TOKEN_INVALID');
  });

  it('lets the token of the session that was kept through', async () => {
    const { service, open } = sessionHarness();
    const kept = await open('user-ada');
    await open('user-ada');
    const guard = makeGuard(tokenOf('user-ada', kept), false, service);
    const { context, req } = makeContext({ authorization: 'Bearer good' });

    await service.revokeAllForUser('user-ada', kept);

    expect(guard.canActivate(context)).toBe(true);
    expect(req.user?.sid).toBe(kept);
  });

  it("lets another account's token through", async () => {
    const { service, open } = sessionHarness();
    await open('user-ada');
    const other = await open('user-bob');
    const guard = makeGuard(tokenOf('user-bob', other), false, service);
    const { context } = makeContext({ authorization: 'Bearer good' });

    await service.revokeAllForUser('user-ada');

    expect(guard.canActivate(context)).toBe(true);
  });

  it('lets a token that names no session through: an agent runtime has none to end', async () => {
    const { service, open } = sessionHarness();
    await open('user-ada');
    await service.revokeAllForUser('user-ada');
    const guard = makeGuard(
      () => ({
        sub: 'agent:agent-1',
        email: 'agent-agent-1@ranch.local',
        roles: ['Agent'] as IAuthTokenPayload['roles'],
      }),
      false,
      service,
    );
    const { context } = makeContext({ authorization: 'Bearer agent' });

    expect(guard.canActivate(context)).toBe(true);
  });
});

/**
 * RANCH-79 (A7), failing closed. When the sessions ended before this start
 * could not be read, the guard's memory is not the whole truth, and a token
 * that names a session is checked against that session's row instead: the
 * one case in which this guard reads the database, one row per request,
 * until the read at start has succeeded in the background.
 */
describe('JwtAuthGuard — while the ended sessions are not read yet (RANCH-79)', () => {
  const tokenOf = (sub: string, sid?: string) => (): IAuthTokenPayload => ({
    sub,
    email: 'ada@example.com',
    roles: ['Admin'] as IAuthTokenPayload['roles'],
    ...(sid ? { sid } : {}),
  });

  /**
   * A process whose read of the ended sessions has failed, over rows where
   * user-ada's session was ended before it started and user-bob's is live.
   */
  async function startedBlind(rowsReadable = true) {
    const before = sessionHarness();
    const ended = await before.open('user-ada');
    const live = await before.open('user-bob');
    await before.service.revokeAllForUser('user-ada');
    const rowReads: string[] = [];
    const gateway = {
      ...before.gateway,
      findRevokedSince: () => Promise.reject(new Error('database is down')),
      findById: (id: string) => {
        rowReads.push(id);
        return rowsReadable
          ? before.gateway.findById(id)
          : Promise.reject(new Error('database is down'));
      },
    } as unknown as ISessionGateway;
    const sessions = new SessionService(gateway, {
      get: () => undefined,
    } as unknown as ConfigService);
    await sessions.onApplicationBootstrap();
    // The retry in the background is not what these cases are about.
    sessions.onModuleDestroy();
    return { sessions, ended, live, rowReads };
  }

  it('refuses the token of a session ended before the start, by the mark on its row', async () => {
    const { sessions, ended } = await startedBlind();
    const guard = makeGuard(tokenOf('user-ada', ended), false, sessions);
    const { context, req } = makeContext({ authorization: 'Bearer good' });

    const err = await Promise.resolve()
      .then(() => guard.canActivate(context))
      .catch((e: unknown) => e);

    expect(err).toBeInstanceOf(UnauthorizedException);
    expect((err as UnauthorizedException).getResponse()).toEqual({
      code: 'TOKEN_INVALID',
      message: 'This session has ended. Sign in again.',
    });
    expect(req.user).toBeUndefined();
  });

  it('lets the token of a live session through, at one read of its row', async () => {
    const { sessions, live, rowReads } = await startedBlind();
    const guard = makeGuard(tokenOf('user-bob', live), false, sessions);
    const { context, req } = makeContext({ authorization: 'Bearer good' });

    await expect(
      Promise.resolve().then(() => guard.canActivate(context)),
    ).resolves.toBe(true);

    expect(req.user?.sid).toBe(live);
    expect(rowReads).toEqual([live]);
  });

  it('a token that names no session is let through as before, and nothing is read', async () => {
    const { sessions, rowReads } = await startedBlind();
    const guard = makeGuard(tokenOf('agent:agent-1'), false, sessions);
    const { context, req } = makeContext({ authorization: 'Bearer agent' });

    expect(guard.canActivate(context)).toBe(true);

    expect(req.user?.sub).toBe('agent:agent-1');
    expect(rowReads).toEqual([]);
  });

  it('a public route is not asked anything', async () => {
    const { sessions, ended, rowReads } = await startedBlind();
    const guard = makeGuard(tokenOf('user-ada', ended), true, sessions);
    const { context } = makeContext({ authorization: 'Bearer good' });

    expect(guard.canActivate(context)).toBe(true);
    expect(rowReads).toEqual([]);
  });

  it('lets nobody with a session through while even the row cannot be read: 503, try again', async () => {
    const { sessions, live } = await startedBlind(false);
    const guard = makeGuard(tokenOf('user-bob', live), false, sessions);
    const { context, req } = makeContext({ authorization: 'Bearer good' });

    const err = await Promise.resolve()
      .then(() => guard.canActivate(context))
      .catch((e: unknown) => e);

    expect(err).toBeInstanceOf(ServiceUnavailableException);
    expect((err as ServiceUnavailableException).getResponse()).toMatchObject({
      code: 'SESSION_CHECK_UNAVAILABLE',
    });
    expect(req.user).toBeUndefined();
  });
});
