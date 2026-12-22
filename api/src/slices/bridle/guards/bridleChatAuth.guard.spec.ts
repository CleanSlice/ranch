import {
  ForbiddenException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { ShareLinkService } from '#/agent/shareLink/domain';
import type { ConsoleReachService } from '../domain';
import { BridleChatAuthGuard } from './bridleChatAuth.guard';
import type { IChatAuthRequest } from './bridleChatAuth.guard';

/**
 * The guard is the only thing standing between a share visitor and every
 * attachment ever uploaded to an agent, so each branch is pinned here: who is
 * let through, what identity they end up with, and which status code the
 * refusals carry (403 for a rejected share link — a 401 would bounce the
 * console's axios interceptor to /login).
 */

interface IStubs {
  verify?: (token: string) => Record<string, unknown>;
  authorizeChat?: (
    token: string,
    agentId: string,
    visitorId: string,
  ) => Promise<string>;
  admits?: (session: unknown, agentId: string) => Promise<boolean>;
  /** The console sessions that were ended (RANCH-79); default: none. */
  ended?: string[];
}

function makeGuard(stubs: IStubs = {}) {
  const calls: Array<[string, string, string]> = [];
  const jwt = {
    verify:
      stubs.verify ??
      (() => ({ sub: 'user-1', sid: 'session-1', roles: ['User'] })),
  } as unknown as JwtService;
  const shareLinks = {
    authorizeChat: async (
      token: string,
      agentId: string,
      visitorId: string,
    ) => {
      calls.push([token, agentId, visitorId]);
      if (stubs.authorizeChat)
        return stubs.authorizeChat(token, agentId, visitorId);
      return `share-${visitorId}`;
    },
  } as unknown as ShareLinkService;

  // The access lists are not what these tests are about: every console
  // person is admitted unless a test says otherwise.
  const admits = jest.fn(stubs.admits ?? (() => Promise.resolve(true)));
  const reach = {
    admits,
    // The lists' answer; the public-agent rule has its own spec (RANCH-85).
    admitsFrom: (session: unknown, agentId: string) => admits(session, agentId),
    ended: (session: { sid: string } | null) =>
      Promise.resolve(!!session && (stubs.ended ?? []).includes(session.sid)),
  } as unknown as ConsoleReachService;

  return {
    guard: new BridleChatAuthGuard(jwt, shareLinks, reach),
    calls,
    admits,
  };
}

function makeContext(
  headers: Record<string, string | undefined>,
  params: Record<string, string> = { agentId: 'agent-1' },
): { context: ExecutionContext; req: IChatAuthRequest } {
  const req = { headers, params } as unknown as IChatAuthRequest;
  const context = {
    switchToHttp: () => ({ getRequest: () => req }),
  } as unknown as ExecutionContext;
  return { context, req };
}

describe('BridleChatAuthGuard — JWT callers', () => {
  it('accepts a valid bearer token and uses its sub as the chat client id', async () => {
    const { guard } = makeGuard();
    const { context, req } = makeContext({ authorization: 'Bearer jwt-token' });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(req.chatAuth).toEqual({
      clientId: 'user-1',
      kind: 'jwt',
      console: { userId: 'user-1', sid: 'session-1', role: 'User' },
    });
    expect(req.user?.sub).toBe('user-1');
  });

  // What the attachment rule asks about (RANCH-79): "any object of this
  // agent" is for a console session that manages it. The guard used to drop
  // the session, so the service could not tell a person from a service
  // token and let every signed token through.
  it.each([
    [
      'an agent’s service token',
      { sub: 'agent:agent-a', roles: ['Agent'] },
      'agent:agent-a',
    ],
    [
      'an embed token',
      { sub: 'wslid-A1234567', roles: [], typ: 'embed' },
      'wslid-A1234567',
    ],
  ])(
    'leaves no console session behind for %s',
    async (_name, payload, clientId) => {
      const { guard } = makeGuard({ verify: () => payload });
      const { context, req } = makeContext({
        authorization: 'Bearer jwt-token',
      });

      await expect(guard.canActivate(context)).resolves.toBe(true);
      expect(req.chatAuth).toEqual({ clientId, kind: 'jwt' });
    },
  );

  it('gives the Owner the admin client id, and an Admin their own, both marked as administrators', async () => {
    // Same mapping as resolveRequester and the websocket handler, by the
    // same function. The Owner keeps the conversation every administrator
    // shared; an Admin is their own client since CLEAN-236.
    const asOwner = makeGuard({
      verify: () => ({ sub: 'user-9', sid: 'session-1', roles: ['Owner'] }),
    });
    const owner = makeContext({ authorization: 'Bearer jwt-token' });
    await asOwner.guard.canActivate(owner.context);
    expect(owner.req.chatAuth).toEqual({
      clientId: 'admin',
      kind: 'jwt',
      isAdmin: true,
      console: { userId: 'user-9', sid: 'session-1', role: 'Owner' },
    });

    const asAdmin = makeGuard({
      verify: () => ({ sub: 'user-7', sid: 'session-1', roles: ['Admin'] }),
    });
    const admin = makeContext({ authorization: 'Bearer jwt-token' });
    await asAdmin.guard.canActivate(admin.context);
    expect(admin.req.chatAuth).toEqual({
      clientId: 'user-7',
      kind: 'jwt',
      isAdmin: true,
      console: { userId: 'user-7', sid: 'session-1', role: 'Admin' },
    });
  });

  it('never consults the share link service for a JWT caller', async () => {
    const { guard, calls } = makeGuard();
    const { context } = makeContext({
      authorization: 'Bearer jwt-token',
      'x-share-token': 'sl_token',
      'x-share-visitor': 'v1',
    });

    await guard.canActivate(context);
    expect(calls).toHaveLength(0);
  });

  it('rejects an expired bearer with 401 TOKEN_EXPIRED when no share headers are offered', async () => {
    // The console renews and retries on this code (CLEAN-72).
    const { guard } = makeGuard({
      verify: () => {
        throw Object.assign(new Error('jwt expired'), {
          name: 'TokenExpiredError',
        });
      },
    });
    const { context } = makeContext({ authorization: 'Bearer stale' });

    await expect(guard.canActivate(context)).rejects.toMatchObject({
      status: 401,
      response: { code: 'TOKEN_EXPIRED' },
    });
  });

  it('rejects a forged bearer with 401 TOKEN_INVALID when no share headers are offered', async () => {
    const { guard } = makeGuard({
      verify: () => {
        throw Object.assign(new Error('invalid signature'), {
          name: 'JsonWebTokenError',
        });
      },
    });
    const { context } = makeContext({ authorization: 'Bearer forged' });

    const err = await guard.canActivate(context).catch((e) => e);
    expect(err).toBeInstanceOf(UnauthorizedException);
    expect(err.getResponse()).toMatchObject({ code: 'TOKEN_INVALID' });
  });

  it('rejects a signed token that carries no usable subject', async () => {
    // A payload with neither an admin role nor a `sub` proves nothing. Letting
    // it through would put an undefined identity on the request, and an
    // undefined identity is precisely the one an ownership check must not be
    // skipped for.
    const { guard } = makeGuard({
      verify: () => ({ email: 'nobody@example.com' }),
    });
    const { context, req } = makeContext({ authorization: 'Bearer jwt-token' });

    await expect(guard.canActivate(context)).rejects.toMatchObject({
      status: 401,
      response: { code: 'TOKEN_INVALID' },
    });
    expect(req.chatAuth).toBeUndefined();
  });

  it('lets a subject-less token fall through to a valid share pair', async () => {
    const { guard } = makeGuard({ verify: () => ({ roles: ['User'] }) });
    const { context, req } = makeContext({
      authorization: 'Bearer jwt-token',
      'x-share-token': 'sl_token',
      'x-share-visitor': 'v1',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(req.chatAuth).toEqual({ clientId: 'share-v1', kind: 'share' });
  });

  it('falls through to the share pair when a stale token rides along', async () => {
    // A console user whose session expired opening a share link would
    // otherwise be 401'd on upload while message/sync happily accepted them.
    const { guard } = makeGuard({
      verify: () => {
        throw new Error('jwt expired');
      },
    });
    const { context, req } = makeContext({
      authorization: 'Bearer stale',
      'x-share-token': 'sl_token',
      'x-share-visitor': 'v1',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(req.chatAuth).toEqual({ clientId: 'share-v1', kind: 'share' });
  });

  it('answers 404 for an agent the access lists hide, and sets no identity', async () => {
    // The same answer as for an agent that does not exist (CLEAN-231), asked
    // about the agent id in the path.
    const { guard, admits } = makeGuard({
      admits: () => Promise.resolve(false),
    });
    const { context, req } = makeContext(
      { authorization: 'Bearer jwt-token' },
      { agentId: 'agent-hidden' },
    );

    const err = await guard.canActivate(context).catch((e) => e);
    expect(err).toBeInstanceOf(NotFoundException);
    expect(err.message).toBe('Agent not found');
    expect(admits.mock.calls[0][1]).toBe('agent-hidden');
    expect(req.chatAuth).toBeUndefined();
    expect(req.user).toBeUndefined();
  });
});

describe('BridleChatAuthGuard — share visitors', () => {
  it('accepts the header pair and adopts the share client id', async () => {
    const { guard, calls } = makeGuard();
    const { context, req } = makeContext({
      'x-share-token': 'sl_token',
      'x-share-visitor': 'visitor-7',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(req.chatAuth).toEqual({
      clientId: 'share-visitor-7',
      kind: 'share',
    });
    expect(calls).toEqual([['sl_token', 'agent-1', 'visitor-7']]);
    expect(req.user).toBeUndefined();
  });

  it('authorizes against the agent id in the path, not one the caller picks', async () => {
    const { guard, calls } = makeGuard();
    const { context } = makeContext(
      { 'x-share-token': 'sl_token', 'x-share-visitor': 'v1' },
      { agentId: 'agent-42' },
    );

    await guard.canActivate(context);
    expect(calls[0][1]).toBe('agent-42');
  });

  it('propagates the service 403 for a revoked or foreign token', async () => {
    const { guard } = makeGuard({
      authorizeChat: () =>
        Promise.reject(new ForbiddenException({ code: 'SHARE_LINK_INVALID' })),
    });
    const { context } = makeContext({
      'x-share-token': 'sl_dead',
      'x-share-visitor': 'v1',
    });

    await expect(guard.canActivate(context)).rejects.toMatchObject({
      status: 403,
      response: { code: 'SHARE_LINK_INVALID' },
    });
  });

  it('propagates the service 403 for a missing or malformed visitor id', async () => {
    const { guard, calls } = makeGuard({
      authorizeChat: () =>
        Promise.reject(
          new ForbiddenException({ code: 'SHARE_VISITOR_INVALID' }),
        ),
    });
    const { context } = makeContext({ 'x-share-token': 'sl_token' });

    await expect(guard.canActivate(context)).rejects.toMatchObject({
      status: 403,
      response: { code: 'SHARE_VISITOR_INVALID' },
    });
    // The empty visitor still reaches the service, which owns the format rule.
    expect(calls).toEqual([['sl_token', 'agent-1', '']]);
  });
});

describe('BridleChatAuthGuard — no credentials', () => {
  it('answers 401 TOKEN_MISSING', async () => {
    const { guard } = makeGuard();
    const { context } = makeContext({});

    await expect(guard.canActivate(context)).rejects.toMatchObject({
      status: 401,
      response: { code: 'TOKEN_MISSING' },
    });
  });

  it('treats a visitor id without a token as no credentials at all', async () => {
    const { guard, calls } = makeGuard();
    const { context } = makeContext({ 'x-share-visitor': 'v1' });

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(calls).toHaveLength(0);
  });

  it('treats an EMPTY share token as offered, not absent', async () => {
    // Otherwise `X-Share-Token:` with nothing after it would slip past the
    // share branch and land on the 401 (or worse, an unchecked path).
    const { guard, calls } = makeGuard({
      authorizeChat: () =>
        Promise.reject(new ForbiddenException({ code: 'SHARE_LINK_INVALID' })),
    });
    const { context } = makeContext({
      'x-share-token': '',
      'x-share-visitor': 'v1',
    });

    await expect(guard.canActivate(context)).rejects.toMatchObject({
      status: 403,
      response: { code: 'SHARE_LINK_INVALID' },
    });
    expect(calls).toEqual([['', 'agent-1', 'v1']]);
  });

  it('reads the first value of a repeated share header', async () => {
    const { guard, calls } = makeGuard();
    const req = makeContext({});
    (req.req as unknown as { headers: Record<string, unknown> }).headers = {
      'x-share-token': ['sl_token', 'sl_other'],
      'x-share-visitor': ['v1'],
    };

    await expect(guard.canActivate(req.context)).resolves.toBe(true);
    expect(calls).toEqual([['sl_token', 'agent-1', 'v1']]);
  });
});

describe('BridleChatAuthGuard — acting tokens (CLEAN-232)', () => {
  // The chat surface accepts embed tokens, so it has to say no to this one
  // itself: an acting token names a person for a tool call and is no chat
  // credential, whoever presents it.
  const acting = () => ({
    sub: 'user-owner',
    email: '',
    roles: [],
    sid: 'session-1',
    typ: 'acting',
    aud: 'agent:ranch',
  });

  it('rejects one with 401 TOKEN_INVALID and sets no identity', async () => {
    const { guard } = makeGuard({ verify: acting });
    const { context, req } = makeContext({ authorization: 'Bearer acting' });

    await expect(guard.canActivate(context)).rejects.toMatchObject({
      response: { code: 'TOKEN_INVALID' },
    });
    expect(req.chatAuth).toBeUndefined();
    expect(req.user).toBeUndefined();
  });

  it('rejects one that claims an admin role as well', async () => {
    const { guard } = makeGuard({
      verify: () => ({ ...acting(), roles: ['Owner'] }),
    });
    const { context, req } = makeContext({ authorization: 'Bearer acting' });

    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(req.chatAuth).toBeUndefined();
  });

  it('lets a valid share pair decide when one rides along, as for any unusable token', async () => {
    const { guard } = makeGuard({ verify: acting });
    const { context, req } = makeContext({
      authorization: 'Bearer acting',
      'x-share-token': 'sl_live',
      'x-share-visitor': 'v-1',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(req.chatAuth).toEqual({ clientId: 'share-v-1', kind: 'share' });
    expect(req.user).toBeUndefined();
  });
});

/**
 * RANCH-8, audit §3: a token issued for one job is no chat credential. The
 * attachment, source content and rating routes answer it exactly as a
 * forged bearer: 401, nothing on the request.
 */
describe('BridleChatAuthGuard — purpose tokens (RANCH-8)', () => {
  const PURPOSE: [string, Record<string, unknown>][] = [
    ['browser view link', { sub: 'user-1', sid: 'bs-1', scope: 'browser:vnc' }],
    [
      'browser view link, typed',
      { sub: 'user-1', sid: 'bs-1', scope: 'browser:vnc', typ: 'vnc' },
    ],
    [
      'browser extension',
      {
        sub: 'user-1',
        agentId: 'agent-1',
        userId: 'user-1',
        scope: 'browser:cookies',
        typ: 'ext-browser',
      },
    ],
    [
      'integration extension',
      { sub: 'user-1', scope: 'integration:cookies', typ: 'ext-integration' },
    ],
    [
      'file open link',
      {
        sub: 'open-link',
        agentId: 'agent-1',
        path: 'a.md',
        kind: 'text',
        typ: 'open-link',
      },
    ],
  ];

  it.each(PURPOSE)(
    '%s: 401, and the lists are never asked',
    async (_label, payload) => {
      const { guard, admits } = makeGuard({ verify: () => payload });
      const { context, req } = makeContext({ authorization: 'Bearer purpose' });
      const err = await guard.canActivate(context).catch((e: unknown) => e);
      expect(err).toBeInstanceOf(UnauthorizedException);
      expect((err as UnauthorizedException).getResponse()).toMatchObject({
        code: 'TOKEN_INVALID',
      });
      expect(req.chatAuth).toBeUndefined();
      expect(admits).not.toHaveBeenCalled();
    },
  );
});

/**
 * RANCH-79 (A7, FR-036). A console session that was ended (a sign-out, a
 * new password, a disabling, a new role, a deletion) is no chat credential
 * from that moment, though its access token still verifies. The answer is
 * the one the consoles renew on, in words that say what happened; not the
 * "Agent not found" of a hidden agent, which would send the person looking
 * for an agent instead of signing in.
 */
describe('BridleChatAuthGuard — a console session that was ended (RANCH-79)', () => {
  it('answers 401 TOKEN_INVALID with what happened, and never asks the lists', async () => {
    const { guard, admits } = makeGuard({ ended: ['session-1'] });
    const { context, req } = makeContext({ authorization: 'Bearer jwt-token' });

    const err = await guard.canActivate(context).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(UnauthorizedException);
    expect((err as UnauthorizedException).getResponse()).toEqual({
      code: 'TOKEN_INVALID',
      message: 'This session has ended. Sign in again.',
    });
    expect(req.chatAuth).toBeUndefined();
    expect(req.user).toBeUndefined();
    expect(admits).not.toHaveBeenCalled();
  });

  it('lets another session of the same person through', async () => {
    const { guard } = makeGuard({ ended: ['session-0'] });
    const { context, req } = makeContext({ authorization: 'Bearer jwt-token' });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(req.chatAuth?.console?.sid).toBe('session-1');
  });

  it('lets a valid share pair decide when one rides along, as for any unusable token', async () => {
    const { guard } = makeGuard({ ended: ['session-1'] });
    const { context, req } = makeContext({
      authorization: 'Bearer jwt-token',
      'x-share-token': 'sl_live',
      'x-share-visitor': 'v-1',
    });

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(req.chatAuth).toEqual({ clientId: 'share-v-1', kind: 'share' });
    expect(req.user).toBeUndefined();
  });
});
