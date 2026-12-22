import { ForbiddenException } from '@nestjs/common';
import { BrowserDisplay } from './domain/browserDisplay';
import type { Request } from 'express';
import { BrowserTool } from './browser.tool';
import { MCP_TOOL_METADATA_KEY, toolAudienceOf } from '#/mcp/decorators';
import type { ToolMetadata } from '#/mcp/decorators';
import { asGuest, asPerson, asTrustedAgent } from '#/mcp/testing';
import { UserRoleTypes } from '#/user/user/domain';

/**
 * The browser tools act for the person the call is made for. CLEAN-109 added
 * the confirmation gate on the two that interrupt a session; CLEAN-232 took
 * the `userId` argument away, because it was whatever the model wrote: any
 * agent runtime could open, reset or list the sessions of any user it named.
 *
 * RANCH-79 (A11): the gateway answers an open and a reset with the pool's
 * control address, which carries the pool's shared token. That is for the
 * agent's runtime, through its own door (`browser.internal.controller.ts`).
 * A tool result lands in a model's context and a transcript, so the stub
 * below answers the way the real gateway does and the tools must leave the
 * address behind.
 */
const POOL_TOKEN = 'POOL-TOKEN-SENTINEL-91c2';
const CONTROL_ADDRESS = `ws://pool.internal:3000/chromium?token=${POOL_TOKEN}&launch=%7B%7D`;
const VIEW_LINK = 'https://pool.example.com/live?id=s&token=view-only';
const sessionRow = () => ({
  id: 's',
  userId: 'u',
  accountKey: 'instagram:miybot',
  status: 'active',
  lastUsedAt: new Date('2026-12-19T10:00:00.000Z'),
  createdAt: new Date('2026-12-19T09:00:00.000Z'),
  updatedAt: new Date('2026-12-19T10:00:00.000Z'),
});
const connection = () => ({
  session: sessionRow(),
  cdpUrl: CONTROL_ADDRESS,
  vncUrl: VIEW_LINK,
});

const harness = () => {
  const gateway = {
    openSession: jest.fn(async () => connection()),
    closeSession: jest.fn(async () => undefined),
    resetSession: jest.fn(async () => connection()),
    mintVncUrl: jest.fn(async () => 'vnc://login'),
    setStatus: jest.fn(async () => ({ id: 's', status: 'idle' })),
    findAll: jest.fn(async () => []),
  };
  const tool = new BrowserTool(gateway as never);
  return { tool, gateway };
};

const request = (roles: UserRoleTypes[]): Request =>
  ({
    user: { sub: 'agent:agent-ops', email: '', roles },
  }) as unknown as Request;

/** A plain agent runtime answering the signed-in person «u». */
const forUser = () =>
  asPerson(request([UserRoleTypes.Agent]), UserRoleTypes.User, 'u');

const textOf = (r: { content: { text: string }[] }) => r.content[0].text;

describe('BrowserTool — destructive tools require confirm', () => {
  it('closes a session once confirmed', async () => {
    const { tool, gateway } = harness();
    const result = await tool.close(
      { sessionId: 's', confirm: true },
      null,
      forUser(),
    );
    expect(gateway.closeSession).toHaveBeenCalledWith('u', 's');
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toContain('"sessionId": "s"');
  });

  it('refuses to close without confirm and names the session', async () => {
    const { tool, gateway } = harness();
    const result = await tool.close({ sessionId: 's' }, null, forUser());
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('close the browser session s');
    expect(textOf(result)).toContain('confirm: true');
    expect(gateway.closeSession).not.toHaveBeenCalled();
  });

  it('resets a session once confirmed and refuses otherwise', async () => {
    const { tool, gateway } = harness();
    expect(
      (await tool.reset({ sessionId: 's' }, null, forUser())).isError,
    ).toBe(true);
    expect(gateway.resetSession).not.toHaveBeenCalled();
    const result = await tool.reset(
      { sessionId: 's', confirm: true },
      null,
      forUser(),
    );
    expect(gateway.resetSession).toHaveBeenCalledWith('u', 's');
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toContain(VIEW_LINK);
  });
});

describe('BrowserTool — the control address stays with the runtime (RANCH-79)', () => {
  const expectView = (result: { content: { text: string }[] }) => {
    const text = textOf(result);
    expect(text).not.toContain('cdpUrl');
    expect(text).not.toContain(POOL_TOKEN);
    expect(text).not.toContain('ws://');
    // What a person can use is all that is left: the session and the link
    // to look at it.
    expect(JSON.parse(text)).toEqual({
      session: JSON.parse(JSON.stringify(sessionRow())) as unknown,
      vncUrl: VIEW_LINK,
    });
  };

  it('opening a session answers with the session and the view link only', async () => {
    const { tool } = harness();
    expectView(
      await tool.open({ accountKey: 'instagram:miybot' }, null, forUser()),
    );
  });

  it('resetting a session answers with the session and the view link only', async () => {
    const { tool } = harness();
    expectView(
      await tool.reset({ sessionId: 's', confirm: true }, null, forUser()),
    );
  });

  it('a field the gateway grows later does not travel either', async () => {
    const { tool, gateway } = harness();
    gateway.openSession.mockResolvedValue({
      ...connection(),
      poolToken: POOL_TOKEN,
    } as never);
    expectView(
      await tool.open({ accountKey: 'instagram:miybot' }, null, forUser()),
    );
  });

  it('no tool promises the model a control address', () => {
    const proto = BrowserTool.prototype as unknown as Record<string, object>;
    for (const method of ['open', 'reset']) {
      const metadata = Reflect.getMetadata(
        MCP_TOOL_METADATA_KEY,
        proto[method],
      ) as ToolMetadata;
      expect(metadata.description).not.toMatch(/cdp/i);
    }
  });
});

describe('BrowserTool — whose sessions (CLEAN-232)', () => {
  it('is a person tool', () => {
    expect(toolAudienceOf(BrowserTool, undefined)).toBe('person');
  });

  it('acts for the person the call is made for, in every tool', async () => {
    const { tool, gateway } = harness();

    await tool.open(
      {
        accountKey: 'instagram:miybot',
        loginUrl: 'https://example.test/login',
      },
      null,
      forUser(),
    );
    await tool.loginUrl({ sessionId: 's' }, null, forUser());
    await tool.setStatus(
      { sessionId: 's', status: 'idle' as never },
      null,
      forUser(),
    );
    await tool.list({}, null, forUser());

    expect(gateway.openSession).toHaveBeenCalledWith(
      'u',
      'instagram:miybot',
      'https://example.test/login',
    );
    expect(gateway.mintVncUrl).toHaveBeenCalledWith('u', 's');
    expect(gateway.setStatus).toHaveBeenCalledWith('u', 's', 'idle');
    expect(gateway.findAll).toHaveBeenCalledWith({
      userId: 'u',
      status: undefined,
    });
  });

  it('ignores a userId the model still sends: nobody acts for another account', async () => {
    const { tool, gateway } = harness();

    await tool.list({ userId: 'user-owner' } as never, null, forUser());
    await tool.reset(
      { userId: 'user-owner', sessionId: 's', confirm: true } as never,
      null,
      forUser(),
    );

    expect(gateway.findAll).toHaveBeenCalledWith({
      userId: 'u',
      status: undefined,
    });
    expect(gateway.resetSession).toHaveBeenCalledWith('u', 's');
  });

  it('refuses every tool when no person is behind the call, and touches nothing', async () => {
    const { tool, gateway } = harness();
    const callers = [
      () => request([UserRoleTypes.Agent]),
      () => asGuest(request([UserRoleTypes.Owner])),
      // The agent acting for itself has no browser sessions of its own,
      // the Ranch admin agent included.
      () => asTrustedAgent(request([UserRoleTypes.Owner])),
    ];

    for (const caller of callers) {
      const calls = [
        () => tool.open({ accountKey: 'paypal:main' }, null, caller()),
        () => tool.close({ sessionId: 's', confirm: true }, null, caller()),
        () => tool.reset({ sessionId: 's', confirm: true }, null, caller()),
        () => tool.loginUrl({ sessionId: 's' }, null, caller()),
        () =>
          tool.setStatus(
            { sessionId: 's', status: 'idle' as never },
            null,
            caller(),
          ),
        () => tool.list({}, null, caller()),
      ];
      for (const call of calls) {
        await expect(call()).rejects.toThrow(
          new ForbiddenException('This needs a signed-in person.'),
        );
      }
    }
    for (const fn of Object.values(gateway)) expect(fn).not.toHaveBeenCalled();
  });

  it('no tool declares a userId parameter any more', () => {
    const proto = BrowserTool.prototype as unknown as Record<string, object>;
    const methods = ['open', 'close', 'reset', 'loginUrl', 'setStatus', 'list'];
    for (const method of methods) {
      const metadata = Reflect.getMetadata(
        MCP_TOOL_METADATA_KEY,
        proto[method],
      ) as ToolMetadata;
      const shape = (
        metadata.parameters as unknown as { shape: Record<string, unknown> }
      ).shape;
      expect(Object.keys(shape)).not.toContain('userId');
    }
  });
});

/**
 * RANCH-79, A10 (interim). The pool shows one browser session at a time.
 * The rule is the gateway's; a tool only has to hand its sentence on, and
 * tell the model beforehand that waiting is an answer and not an error to
 * retry.
 */
describe('BrowserTool — the display is held by one session at a time (RANCH-79)', () => {
  /** The refusal the rule itself throws for a second person. */
  const busy = (): Error => {
    const display = new BrowserDisplay();
    display.take('somebody-else', 'bakery:main', Date.now());
    try {
      display.take('u', 'instagram:miybot', Date.now());
    } catch (e) {
      return e as Error;
    }
    throw new Error('the rule let a second person in');
  };

  it('hands the waiting sentence on as it is, from the three tools that need the display', async () => {
    const { tool, gateway } = harness();
    const refusal = busy();
    gateway.openSession.mockRejectedValue(refusal);
    gateway.resetSession.mockRejectedValue(refusal);
    gateway.mintVncUrl.mockRejectedValue(refusal);

    for (const call of [
      tool.open({ accountKey: 'instagram:miybot' }, null, forUser()),
      tool.reset({ sessionId: 's', confirm: true }, null, forUser()),
      tool.loginUrl({ sessionId: 's' }, null, forUser()),
    ]) {
      const error = await call.then(
        () => null,
        (e: Error) => e,
      );
      expect(error).toBe(refusal);
      expect(error?.message).toContain('Another person is using');
      expect(error?.message).toContain('UTC');
    }
  });

  it('tells the model that a held display is waited for, not retried', () => {
    const proto = BrowserTool.prototype as unknown as Record<string, object>;
    for (const method of ['open', 'reset', 'loginUrl']) {
      const metadata = Reflect.getMetadata(
        MCP_TOOL_METADATA_KEY,
        proto[method],
      ) as ToolMetadata;
      expect(metadata.description).toContain('one browser session at a time');
      expect(metadata.description).toContain('do not call again before');
    }
  });
});
