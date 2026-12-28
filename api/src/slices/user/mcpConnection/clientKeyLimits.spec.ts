import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { Request } from 'express';
import { asPerson } from '#/mcp/testing';
import type { ToolResult } from '#/mcp/tooling';
import { ApiKeyTool } from '#/user/apiKey/apiKey.tool';
import { ApiKeyScopeTypes } from '#/user/apiKey/domain';
import { UserRoleTypes } from '#/user/user/domain';
import { UserTool } from '#/user/user/user.tool';
import {
  CLIENT_KEY_CONSOLE_ONLY,
  clientKeyRefusal,
  markClientKeyRequest,
  viaClientKey,
} from './domain/clientKeyLimits';

/**
 * A client key is bounded on purpose (RANCH-121): it opens the tool server
 * only, it ends by itself, and removing its connection stops the client. A
 * key that could issue another credential would undo all three, so a call
 * that arrived with one is refused the tools that issue or change a sign-in
 * credential, whatever role the account has. Here even for the Owner.
 */
const ownersBearer = (): Request =>
  ({
    user: { sub: 'owner-1', email: '', roles: [UserRoleTypes.Owner] },
  }) as unknown as Request;

/** The Owner's call as the MCP handler hands it to a tool: a view of the request. */
function call(withKey: boolean): Request {
  const request = ownersBearer();
  if (withKey) markClientKeyRequest(request);
  const view = Object.create(request) as Request;
  return asPerson(view, UserRoleTypes.Owner, 'owner-1');
}

const read = (result: ToolResult): Record<string, unknown> =>
  JSON.parse((result.content[0] as { text: string }).text) as Record<
    string,
    unknown
  >;

const refusedForTheKey = (result: ToolResult): boolean =>
  read(result).reason === 'console_only' &&
  read(result).error === CLIENT_KEY_CONSOLE_ONLY;

/** A dependency whose every method resolves to nothing, and counts its calls. */
function anything() {
  const calls: string[] = [];
  const fake = new Proxy(
    {},
    {
      get: (_target, name) => {
        if (name === 'then') return undefined;
        return (..._args: unknown[]) => {
          calls.push(String(name));
          return Promise.resolve(null);
        };
      },
    },
  );
  return { fake: fake as never, calls };
}

describe('the mark of a client key', () => {
  it('is read on the request and through a view of it, and on nothing else', () => {
    const request = ownersBearer();
    expect(viaClientKey(request)).toBe(false);
    expect(clientKeyRefusal(request)).toBeNull();

    markClientKeyRequest(request);
    expect(viaClientKey(request)).toBe(true);
    expect(viaClientKey(Object.create(request))).toBe(true);
    for (const nothing of [null, undefined, 'a string', 7]) {
      expect(viaClientKey(nothing)).toBe(false);
    }
  });
});

describe('a call that arrived with a client key', () => {
  it('cannot mint an API key, the Owner’s included', async () => {
    const gateway = anything();
    const service = anything();
    const tool = new ApiKeyTool(gateway.fake, service.fake);
    const args = { name: 'Site embed', scopes: [ApiKeyScopeTypes.Admin] };

    expect(
      refusedForTheKey(await tool.createApiKey(args, null, call(true))),
    ).toBe(true);
    expect(service.calls).toEqual([]);

    // The same call from the console's own session goes on to the rule.
    await tool.createApiKey(args, null, call(false)).catch(() => undefined);
    expect(service.calls).toContain('issue');
  });

  it('cannot create an account', async () => {
    const users = anything();
    const tool = new UserTool(
      users.fake,
      anything().fake,
      anything().fake,
      anything().fake,
    );

    const result = await tool.createUser(
      { name: 'Ada', email: 'ada@example.com', password: 'a-long-password' },
      null,
      call(true),
    );

    expect(refusedForTheKey(result)).toBe(true);
    expect(users.calls).toEqual([]);
  });

  it.each([
    ['a password', { password: 'a-new-long-password' }],
    ['an email', { email: 'new@example.com' }],
    // Switching an account back on opens a way in, as a new password does.
    ['a disabled account back to active', { status: 'active' as const }],
  ])('cannot change %s, its own account’s included', async (_what, change) => {
    const users = anything();
    const tool = new UserTool(
      users.fake,
      anything().fake,
      anything().fake,
      anything().fake,
    );

    const result = await tool.updateUser(
      { userId: 'owner-1', ...change },
      null,
      call(true),
    );

    expect(refusedForTheKey(result)).toBe(true);
    expect(users.calls).toEqual([]);
  });

  it('may still disable an account: that closes a way in', async () => {
    const users = anything();
    const tool = new UserTool(
      users.fake,
      anything().fake,
      anything().fake,
      anything().fake,
    );

    const result = await tool.updateUser(
      { userId: 'user-9', status: 'disabled' },
      null,
      call(true),
    );

    expect(refusedForTheKey(result)).toBe(false);
    expect(users.calls).toContain('findById');
  });

  it('may still change a name: that is not a way in', async () => {
    const users = anything();
    const tool = new UserTool(
      users.fake,
      anything().fake,
      anything().fake,
      anything().fake,
    );

    const result = await tool.updateUser(
      { userId: 'user-9', name: 'Ada L.' },
      null,
      call(true),
    );

    // The fake knows no such user, so the tool answers its own not-found:
    // it went past the key rule and looked.
    expect(refusedForTheKey(result)).toBe(false);
    expect(users.calls).toContain('findById');
  });
});

describe('every tool that takes a password', () => {
  const SLICES = join(__dirname, '..', '..');

  function toolFiles(dir: string): string[] {
    const out: string[] = [];
    for (const entry of readdirSync(dir)) {
      const full = join(dir, entry);
      if (statSync(full).isDirectory()) {
        if (entry !== 'node_modules') out.push(...toolFiles(full));
      } else if (entry.endsWith('.tool.ts')) {
        out.push(full);
      }
    }
    return out;
  }

  it('asks whether the call came with a client key', () => {
    // A parameter named `password` is a sign-in credential being set. A new
    // tool that takes one is filed here by asking `clientKeyRefusal`.
    const taking = toolFiles(SLICES)
      .filter((file) => /^\s+password:\s/m.test(readFileSync(file, 'utf8')))
      .map((file) => relative(SLICES, file).replace(/\\/g, '/'));
    const asking = taking.filter((file) =>
      readFileSync(join(SLICES, file), 'utf8').includes('clientKeyRefusal('),
    );

    expect(taking).toEqual(['user/user/user.tool.ts']);
    expect(asking).toEqual(taking);
  });
});
