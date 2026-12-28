import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { ModuleRef, Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { SessionService } from '#/user/session/domain/session.service';
import { UserRoleTypes } from '../../user/domain';
import {
  AcceptsClientKey,
  CLIENT_KEY_METADATA_KEY,
} from './acceptsClientKey.decorator';
import { JwtAuthGuard } from './jwtAuth.guard';
import { viaClientKey } from '#/user/mcpConnection/domain/clientKeyLimits';
import { appRoutes } from './__fixtures__/routeTable';

jest.mock('@kubernetes/client-node', () => ({
  KubeConfig: class {
    loadFromDefault() {}
    loadFromCluster() {}
    makeApiClient() {
      return {};
    }
  },
  CoreV1Api: class {},
  CustomObjectsApi: class {},
  Log: class {},
  Watch: class {},
}));

/**
 * A person's client key (RANCH-121) is what they paste into their own MCP
 * client. It opens the tool server and nothing else, and it is read as the
 * person the account is at that request.
 */
const KEY = 'rmc_a-key-somebody-pasted';

class ToolServer {
  @AcceptsClientKey()
  call() {}
}

class AnyOtherRoute {
  call() {}
}

function contextOf(
  target: { prototype: { call: () => void } },
  bearer: string,
) {
  const request: {
    headers: Record<string, string>;
    user?: unknown;
    method: string;
    url: string;
  } = {
    headers: { authorization: `Bearer ${bearer}` },
    method: 'POST',
    url: '/somewhere',
  };
  const context = {
    getHandler: () => target.prototype.call,
    getClass: () => target,
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { context, request };
}

function guardWith(
  personOf: (key: string) => Promise<unknown>,
  withModuleRef = true,
) {
  const jwt = {
    verify: () => {
      throw new Error('a client key is not a JWT and is never verified as one');
    },
    decode: () => null,
  } as unknown as JwtService;
  const sessions = {
    isEnded: () => false,
    endedKnown: true,
  } as unknown as SessionService;
  const moduleRef = { get: () => ({ personOf }) } as unknown as ModuleRef;
  return new JwtAuthGuard(
    jwt,
    new Reflector(),
    sessions,
    withModuleRef ? moduleRef : undefined,
  );
}

const codeOf = async (run: () => unknown): Promise<string | undefined> => {
  try {
    await run();
  } catch (err) {
    if (err instanceof UnauthorizedException) {
      return (err.getResponse() as { code?: string }).code;
    }
    throw err;
  }
  return undefined;
};

describe('a client key at the guard', () => {
  it('is read as its person on the tool server, with today’s role and no session', async () => {
    const guard = guardWith(() =>
      Promise.resolve({ userId: 'user-1', role: UserRoleTypes.Admin }),
    );
    const { context, request } = contextOf(ToolServer, KEY);

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.user).toEqual({
      sub: 'user-1',
      email: '',
      roles: [UserRoleTypes.Admin],
    });
    // And it is said to have come with a key, also to the per-call view the
    // MCP handler makes of the request: credential tools refuse such a call.
    expect(viaClientKey(request)).toBe(true);
    expect(viaClientKey(Object.create(request))).toBe(true);
    expect(JSON.stringify(request)).not.toContain('ranchClientKey');
  });

  it('opens no other route, and is not even looked up there', async () => {
    const personOf = jest.fn(() =>
      Promise.resolve({ userId: 'user-1', role: UserRoleTypes.Owner }),
    );
    const guard = guardWith(personOf);
    const { context, request } = contextOf(AnyOtherRoute, KEY);

    expect(await codeOf(() => guard.canActivate(context))).toBe(
      'TOKEN_INVALID',
    );
    expect(personOf).not.toHaveBeenCalled();
    expect(request.user).toBeUndefined();
  });

  it('is refused when it is unknown, expired, or of an account that is off', async () => {
    const guard = guardWith(() => Promise.resolve(null));
    const { context, request } = contextOf(ToolServer, KEY);

    expect(await codeOf(() => guard.canActivate(context))).toBe(
      'TOKEN_INVALID',
    );
    expect(request.user).toBeUndefined();
  });

  it('is refused where the key service cannot be found', async () => {
    const guard = guardWith(() => Promise.resolve(null), false);
    const { context } = contextOf(ToolServer, KEY);

    expect(await codeOf(() => guard.canActivate(context))).toBe(
      'TOKEN_INVALID',
    );
  });
});

describe('the routes a client key opens', () => {
  it('are the tool server’s, and no other', () => {
    const opened = appRoutes()
      .filter((row) => row.metadata<boolean>(CLIENT_KEY_METADATA_KEY) === true)
      .map((row) => row.route)
      .sort();

    // Adding a route here makes a pasted key a second console session for
    // it. Say in the PR why a tool will not do.
    expect(opened).toEqual(
      [
        'POST /mcp/mcp',
        'GET /mcp/mcp',
        'DELETE /mcp/mcp',
        'GET /mcp/sse',
        'POST /mcp/messages',
      ].sort(),
    );
  });
});
