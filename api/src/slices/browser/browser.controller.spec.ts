import type { Request } from 'express';
import { BrowserController } from './browser.controller';
import { BrowserInternalController } from './browser.internal.controller';
import type { IBrowserGateway } from './domain';
import { BrowserSessionStatusTypes } from './domain';
import type { IAuthTokenPayload } from '#/user/auth/domain';
import type { AgentServiceCheck } from '#/bridle/guards/agentService.check';

/**
 * RANCH-79 (A11). An open and a reset are answered by the gateway with the
 * pool's control address, and that address carries the pool's shared token:
 * whoever holds it drives every browser of the pool. It is for the agent's
 * runtime, which asks through its own door. A console session gets the
 * session and the link to look at it.
 */
const POOL_TOKEN = 'POOL-TOKEN-SENTINEL-91c2';
const CONTROL_ADDRESS = `ws://pool.internal:3000/chromium?token=${POOL_TOKEN}&launch=%7B%7D`;
const VIEW_LINK = 'https://pool.example.com/live?id=s&token=view-only';

const sessionRow = () => ({
  id: 's',
  userId: 'user-1',
  accountKey: 'instagram:miybot',
  status: BrowserSessionStatusTypes.Active,
  lastUsedAt: new Date('2026-12-19T10:00:00.000Z'),
  createdAt: new Date('2026-12-19T09:00:00.000Z'),
  updatedAt: new Date('2026-12-19T10:00:00.000Z'),
});

const world = () => {
  const gateway = {
    openSession: jest.fn(async () => ({
      session: sessionRow(),
      cdpUrl: CONTROL_ADDRESS,
      vncUrl: VIEW_LINK,
    })),
    resetSession: jest.fn(async () => ({
      session: sessionRow(),
      cdpUrl: CONTROL_ADDRESS,
      vncUrl: VIEW_LINK,
    })),
  };
  const typed = gateway as unknown as IBrowserGateway;
  // Whose session it is has its own spec (browser.internal.controller.spec);
  // here the person is taken as named, the way a runtime on the hub key
  // alone is answered.
  const asNamed = {
    personOfRequest: (_req: Request, stated: { claimed: string }) =>
      Promise.resolve(stated.claimed),
  } as unknown as AgentServiceCheck;
  return {
    gateway,
    console: new BrowserController(typed),
    runtime: new BrowserInternalController(typed, asNamed),
  };
};

const runtimeCall = () => ({ headers: {} }) as unknown as Request;

const person = () =>
  ({
    user: { sub: 'user-1', email: '', roles: ['User'] },
  }) as unknown as Request & { user: IAuthTokenPayload };

const expectView = (answer: unknown) => {
  expect(answer).toEqual({ session: sessionRow(), vncUrl: VIEW_LINK });
  const sent = JSON.stringify(answer);
  expect(sent).not.toContain('cdpUrl');
  expect(sent).not.toContain(POOL_TOKEN);
};

describe('BrowserController — a console session never gets the control address', () => {
  it('POST browser/sessions answers with the session and the view link', async () => {
    const { console: routes, gateway } = world();
    expectView(
      await routes.open(
        { accountKey: 'instagram:miybot', loginUrl: undefined },
        person(),
      ),
    );
    expect(gateway.openSession).toHaveBeenCalledWith(
      'user-1',
      'instagram:miybot',
      undefined,
    );
  });

  it('POST browser/sessions/:id/reset answers with the session and the view link', async () => {
    const { console: routes, gateway } = world();
    expectView(await routes.reset('s', person()));
    expect(gateway.resetSession).toHaveBeenCalledWith('user-1', 's');
  });

  it('a field the gateway grows later does not travel either', async () => {
    const { console: routes, gateway } = world();
    gateway.openSession.mockResolvedValue({
      session: sessionRow(),
      cdpUrl: CONTROL_ADDRESS,
      vncUrl: VIEW_LINK,
      poolToken: POOL_TOKEN,
    } as never);
    expectView(await routes.open({ accountKey: 'instagram:miybot' }, person()));
  });
});

describe('BrowserInternalController — the runtime’s door still hands it over', () => {
  // The runtime holds the page open over this address during a login and
  // connects to it for the cookie harvest; taking it away here would stop
  // every agent's browser.
  it('POST browser/internal/sessions returns the control address', async () => {
    const { runtime } = world();
    const answer = await runtime.open(
      { userId: 'user-1', accountKey: 'instagram:miybot' },
      runtimeCall(),
    );
    expect(answer.cdpUrl).toBe(CONTROL_ADDRESS);
    expect(answer.vncUrl).toBe(VIEW_LINK);
  });

  it('POST browser/internal/sessions/:id/reset returns the control address', async () => {
    const { runtime } = world();
    const answer = await runtime.reset(
      's',
      { userId: 'user-1' },
      runtimeCall(),
    );
    expect(answer.cdpUrl).toBe(CONTROL_ADDRESS);
  });
});
