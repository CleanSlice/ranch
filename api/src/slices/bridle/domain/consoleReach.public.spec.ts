import { UserRoleTypes } from '#/user/user/domain';
import { permissionOver } from '#/agent/agent/domain/__fixtures__/agentPermission';
import { noSessionsEnded } from '#/user/session/domain/__fixtures__/sessions';
import { ConsoleReachService } from './consoleReach.service';
import type { IConsoleSession } from './chatIdentity';

/**
 * RANCH-85. A person who signed up reaches no agent until someone gives them
 * one, but the landing's demo is a public agent, open to anyone on its
 * allowed addresses. Their lists do not close it to them there.
 */
describe('ConsoleReachService.admitsFrom', () => {
  const ALLOWED = 'https://landing.test';
  const agents = {
    findById: (id: string) =>
      Promise.resolve(
        id === 'ghost'
          ? null
          : {
              id,
              isAdmin: false,
              createdById: null,
              isPublic: id === 'agent-demo',
              allowedOrigins: [ALLOWED],
            },
      ),
  };
  const make = (opts: { live?: boolean; ended?: boolean } = {}) => {
    const access = {
      liveAccount: (id: string) =>
        Promise.resolve(opts.live === false ? null : { id, role: 'User' }),
      // The lists leave every agent out.
      reaches: () => Promise.resolve(false),
    };
    const sessions = opts.ended
      ? { wasEnded: () => Promise.resolve(true) }
      : noSessionsEnded();
    return new ConsoleReachService(
      access as never,
      agents as never,
      permissionOver(agents),
      sessions as never,
    );
  };
  const session: IConsoleSession = {
    userId: 'user-1',
    sid: 'session-1',
    role: UserRoleTypes.User,
  };

  it('admits a public agent from one of its addresses', async () => {
    expect(await make().admitsFrom(session, 'agent-demo', ALLOWED)).toBe(true);
  });

  it('does not open a private agent, or a public one from elsewhere or from nowhere', async () => {
    const reach = make();
    expect(await reach.admitsFrom(session, 'agent-support', ALLOWED)).toBe(
      false,
    );
    expect(
      await reach.admitsFrom(session, 'agent-demo', 'https://elsewhere.test'),
    ).toBe(false);
    expect(await reach.admitsFrom(session, 'agent-demo', undefined)).toBe(
      false,
    );
    expect(await reach.admitsFrom(session, 'ghost', ALLOWED)).toBe(false);
  });

  it('never admits an ended session or a removed account', async () => {
    expect(
      await make({ ended: true }).admitsFrom(session, 'agent-demo', ALLOWED),
    ).toBe(false);
    expect(
      await make({ live: false }).admitsFrom(session, 'agent-demo', ALLOWED),
    ).toBe(false);
  });
});
