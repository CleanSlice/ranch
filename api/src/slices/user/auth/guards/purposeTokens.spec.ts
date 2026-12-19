import { UnauthorizedException } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { OpenLinkService } from '#/agent/file/domain/openLink.service';
import { JwtAuthGuard } from './jwtAuth.guard';
import {
  PURPOSE_TOKEN_TYPES,
  isPurposeToken,
  type IAuthTokenPayload,
} from '../domain/auth.types';
import { noSessionsEnded } from '#/user/session/domain/__fixtures__/sessions';

/**
 * RANCH-8, audit §3 (FR-007, FR-008). Every token issued for one narrow job
 * names that job in `typ` and is no sign-in anywhere else: the console
 * routes refuse it as they refuse an embed or a call token, and the chat
 * paths do (chatIdentity.allowlist.spec.ts). Its own endpoint takes it with
 * its own `typ`, or with none (a token issued before the change, good until
 * it expires), never with another's.
 */

function guard(payload: Record<string, unknown>) {
  const jwt = {
    verify: () => payload as unknown as IAuthTokenPayload,
    decode: () => ({
      sub: typeof payload.sub === 'string' ? payload.sub : '',
    }),
  } as unknown as JwtService;
  const reflector = { getAllAndOverride: () => false } as unknown as Reflector;
  return new JwtAuthGuard(jwt, reflector, noSessionsEnded());
}

function context() {
  const req = {
    headers: { authorization: 'Bearer purpose' },
    method: 'GET',
    url: '/users',
  } as { user?: IAuthTokenPayload };
  return {
    req,
    context: {
      switchToHttp: () => ({ getRequest: () => req }),
      getHandler: () => undefined,
      getClass: () => undefined,
    } as unknown as ExecutionContext,
  };
}

describe('purpose tokens on console routes (JwtAuthGuard)', () => {
  it.each(PURPOSE_TOKEN_TYPES)(
    '`typ: %s` is 401 TOKEN_INVALID, nothing on the request',
    (typ) => {
      // Roles on it change nothing: a purpose is not a sign-in.
      const g = guard({ sub: 'user-1', roles: ['Owner'], sid: 's', typ });
      const { context: ctx, req } = context();
      let code: string | undefined;
      try {
        g.canActivate(ctx);
      } catch (err) {
        if (!(err instanceof UnauthorizedException)) throw err;
        code = (err.getResponse() as { code?: string }).code;
      }
      expect(code).toBe('TOKEN_INVALID');
      expect(req.user).toBeUndefined();
    },
  );

  it('a console session still passes', () => {
    const g = guard({ sub: 'user-1', roles: ['User'], sid: 's' });
    const { context: ctx, req } = context();
    expect(g.canActivate(ctx)).toBe(true);
    expect(req.user?.sub).toBe('user-1');
  });

  it('isPurposeToken knows the four and nothing else', () => {
    for (const typ of PURPOSE_TOKEN_TYPES) {
      expect(isPurposeToken({ typ })).toBe(true);
    }
    for (const typ of [undefined, 'embed', 'acting', 'handover', 'other']) {
      expect(isPurposeToken({ typ })).toBe(false);
    }
    expect(isPurposeToken(null)).toBe(false);
  });
});

describe('the single-file open link names its job (OpenLinkService)', () => {
  const jwt = new JwtService({ secret: 'test' });
  const links = new OpenLinkService(jwt);

  it('mints `typ: open-link`', () => {
    const { token } = links.mint('agent-1', 'notes.md', 'text');
    expect(jwt.decode<{ typ?: string }>(token)?.typ).toBe('open-link');
  });

  it('opens a link from before the change, which has no typ', () => {
    const old = jwt.sign(
      { sub: 'open-link', agentId: 'agent-1', path: 'notes.md', kind: 'text' },
      { expiresIn: 60 },
    );
    expect(links.verify(old).path).toBe('notes.md');
  });

  it('refuses a token of another purpose that names the same subject', () => {
    for (const typ of ['vnc', 'ext-browser', 'embed']) {
      const other = jwt.sign(
        {
          sub: 'open-link',
          typ,
          agentId: 'agent-1',
          path: 'notes.md',
          kind: 'text',
        },
        { expiresIn: 60 },
      );
      expect(() => links.verify(other)).toThrow(UnauthorizedException);
    }
  });
});
