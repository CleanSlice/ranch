import { UserRoleTypes } from '#/user/user/domain';
import { permissionOver } from '#/agent/agent/domain/__fixtures__/agentPermission';
import {
  noSessionsEnded,
  sessionHarness,
} from '#/user/session/domain/__fixtures__/sessions';
import {
  ADMIN,
  MemoryAgentAccessGateway,
  OWNER,
  USER,
  usersGateway,
} from '#/user/agentAccess/domain/__fixtures__/agentAccess';
import { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';
import { ConsoleReachService } from './consoleReach.service';
import type { IConsoleSession } from './chatIdentity';

/**
 * CLEAN-236. Reading another person's conversation with an agent is
 * supervision of that agent. It used to come with the client id every Owner
 * and Admin shared; it is now asked of the manage rule, for the person
 * behind a console session and for nobody else.
 */
describe('ConsoleReachService.manages', () => {
  const agents = {
    findById: (id: string) =>
      Promise.resolve(
        id === 'ghost'
          ? null
          : { id, isAdmin: id === 'agent-ranch', createdById: null },
      ),
  };
  // Every account is there and enabled here; RANCH-8 cases are below.
  const live = {
    liveAccount: (id: string) => Promise.resolve({ id, role: 'User' }),
  };
  const service = new ConsoleReachService(
    live as never,
    agents as never,
    permissionOver(agents),
    noSessionsEnded(),
  );
  const session = (role: UserRoleTypes): IConsoleSession => ({
    userId: 'user-1',
    sid: 'session-1',
    role,
  });

  it('the Owner manages every agent, the Ranch admin agent included', async () => {
    const owner = session(UserRoleTypes.Owner);
    expect(await service.manages(owner, 'agent-a')).toBe(true);
    expect(await service.manages(owner, 'agent-ranch')).toBe(true);
  });

  it('an Admin manages an ordinary agent, and not the Ranch admin agent', async () => {
    const admin = session(UserRoleTypes.Admin);
    expect(await service.manages(admin, 'agent-a')).toBe(true);
    expect(await service.manages(admin, 'agent-ranch')).toBe(false);
  });

  it('a User manages nothing they did not create', async () => {
    expect(await service.manages(session(UserRoleTypes.User), 'agent-a')).toBe(
      false,
    );
  });

  it('nobody manages an agent that does not exist', async () => {
    expect(await service.manages(session(UserRoleTypes.Owner), 'ghost')).toBe(
      false,
    );
  });

  it('no console session, no management: an embed token, a share visitor, nobody', async () => {
    expect(await service.manages(null, 'agent-a')).toBe(false);
    expect(await service.manages(undefined, 'agent-a')).toBe(false);
  });
});

/**
 * RANCH-8, FR-009. A console token outlives a disabled account until it
 * expires; the chat surface asks whether the account is there and enabled
 * before anything else, for every session, the Owner's included.
 */
describe('ConsoleReachService: a disabled or deleted account', () => {
  const agents = {
    findById: (id: string) =>
      Promise.resolve({ id, isAdmin: false, createdById: null }),
  };
  const dead = new Set(['user-gone']);
  const access = {
    liveAccount: (id: string) =>
      Promise.resolve(dead.has(id) ? null : { id, role: 'User' }),
    reaches: () => Promise.resolve(true),
    onRemoved: jest.fn(() => () => undefined),
    onDisabled: jest.fn(() => () => undefined),
  };
  const service = new ConsoleReachService(
    access as never,
    agents as never,
    permissionOver(agents),
    noSessionsEnded(),
  );
  const session = (userId: string, role: UserRoleTypes): IConsoleSession => ({
    userId,
    sid: 'session-1',
    role,
  });

  it('is not admitted to any chat, whatever its role', async () => {
    for (const role of [
      UserRoleTypes.Owner,
      UserRoleTypes.Admin,
      UserRoleTypes.User,
    ]) {
      expect(await service.admits(session('user-gone', role), 'agent-a')).toBe(
        false,
      );
      expect(await service.manages(session('user-gone', role), 'agent-a')).toBe(
        false,
      );
    }
  });

  it('a live account is admitted as before', async () => {
    expect(
      await service.admits(session('user-1', UserRoleTypes.User), 'agent-a'),
    ).toBe(true);
    expect(
      await service.admits(session('user-1', UserRoleTypes.Owner), 'agent-a'),
    ).toBe(true);
  });

  it('nobody without a session is asked: an embed token, a share visitor', async () => {
    expect(await service.admits(null, 'agent-a')).toBe(true);
  });

  it('listens to disabled accounts as to deleted ones', () => {
    const stop = service.onRemoved(() => undefined);
    expect(access.onRemoved).toHaveBeenCalled();
    expect(access.onDisabled).toHaveBeenCalled();
    stop();
  });
});

/**
 * RANCH-126. A messenger chat that an account confirmed as its own is asked
 * about by that account's id on every message. There is no session behind
 * it; the lists are the ones a console message of that person is put to.
 */
describe('ConsoleReachService.admitsAccount', () => {
  const DISABLED = {
    id: 'user-disabled',
    role: UserRoleTypes.User,
    status: 'disabled',
  };
  function make() {
    const gateway = new MemoryAgentAccessGateway(['A', 'B']);
    const access = new AgentAccessService(
      gateway,
      usersGateway([OWNER, ADMIN, USER, DISABLED]),
    );
    const agents = {
      findById: (id: string) =>
        Promise.resolve(
          gateway.agents.has(id)
            ? { id, isAdmin: false, createdById: null }
            : null,
        ),
    };
    const service = new ConsoleReachService(
      access,
      agents as never,
      permissionOver(agents),
      noSessionsEnded(),
    );
    return { gateway, service };
  }

  it('admits what the account’s lists reach, as a console message of theirs is admitted', async () => {
    const { gateway, service } = make();
    gateway.seed(USER.id, true, [{ agentId: 'A', list: 'allowed' }]);
    const session: IConsoleSession = {
      userId: USER.id,
      sid: 'session-1',
      role: USER.role,
    };

    for (const [agentId, admitted] of [
      ['A', true],
      ['B', false],
    ] as const) {
      expect(await service.admitsAccount(USER.id, agentId)).toBe(admitted);
      expect(await service.admits(session, agentId)).toBe(admitted);
    }
  });

  it('follows the lists as they are now: an agent taken away is lost on the next message', async () => {
    const { gateway, service } = make();
    expect(await service.admitsAccount(ADMIN.id, 'A')).toBe(true);

    gateway.seed(ADMIN.id, false, [{ agentId: 'A', list: 'denied' }]);

    expect(await service.admitsAccount(ADMIN.id, 'A')).toBe(false);
    expect(await service.admitsAccount(ADMIN.id, 'B')).toBe(true);
  });

  it('the Owner is not put to the lists', async () => {
    const { gateway, service } = make();
    gateway.seed(OWNER.id, true, []);

    expect(await service.admitsAccount(OWNER.id, 'A')).toBe(true);
  });

  it('an account that is gone or disabled is not admitted, and neither is an id that names nobody', async () => {
    const { service } = make();

    expect(await service.admitsAccount('user-deleted', 'A')).toBe(false);
    expect(await service.admitsAccount(DISABLED.id, 'A')).toBe(false);
    expect(await service.admitsAccount('', 'A')).toBe(false);
  });

  it('nobody the lists apply to reaches an agent that is gone', async () => {
    const { gateway, service } = make();
    gateway.deleteAgent('B');

    expect(await service.admitsAccount(USER.id, 'B')).toBe(false);
  });
});

/**
 * RANCH-79 (A7, FR-036). A session that was ended (a sign-out, a new
 * password, a disabling, a new role, a deletion) is over on the chat
 * surface at that moment too. Its access token still verifies until it
 * expires, so the surface asks the session service, which remembers.
 */
describe('ConsoleReachService: a console session that was ended (RANCH-79)', () => {
  const agents = {
    findById: (id: string) =>
      Promise.resolve({ id, isAdmin: false, createdById: null }),
  };
  const access = {
    liveAccount: (id: string) => Promise.resolve({ id, role: 'Owner' }),
    reaches: () => Promise.resolve(true),
  };
  async function twoSessions() {
    const sessions = sessionHarness();
    const service = new ConsoleReachService(
      access as never,
      agents as never,
      permissionOver(agents),
      sessions.service,
    );
    const kept = await sessions.open('user-ada');
    const other = await sessions.open('user-ada', 'app');
    const of = (sid: string): IConsoleSession => ({
      userId: 'user-ada',
      sid,
      role: UserRoleTypes.Owner,
    });
    return { service, sessions: sessions.service, kept, other, of };
  }

  it('is admitted to no chat and manages nothing from the moment it ends, the Owner included', async () => {
    const { service, sessions, kept, other, of } = await twoSessions();
    expect(await service.admits(of(other), 'agent-a')).toBe(true);

    await sessions.revokeAllForUser('user-ada', kept);

    expect(await service.live(of(other))).toBe(false);
    expect(await service.admits(of(other), 'agent-a')).toBe(false);
    expect(await service.manages(of(other), 'agent-a')).toBe(false);
  });

  it('leaves the session the change was made in as it was', async () => {
    const { service, sessions, kept, of } = await twoSessions();

    await sessions.revokeAllForUser('user-ada', kept);

    expect(await service.admits(of(kept), 'agent-a')).toBe(true);
    expect(await service.manages(of(kept), 'agent-a')).toBe(true);
  });

  it('says which session ended, for the surface to answer in the right words', async () => {
    const { service, sessions, kept, other, of } = await twoSessions();

    await sessions.revokeAllForUser('user-ada', kept);

    expect(await service.ended(of(other))).toBe(true);
    expect(await service.ended(of(kept))).toBe(false);
  });

  it('nobody without a console session has one to end: an agent, a visitor, an embed token', async () => {
    const { service, sessions } = await twoSessions();
    await sessions.revokeAllForUser('user-ada');

    expect(await service.ended(null)).toBe(false);
    expect(await service.ended(undefined)).toBe(false);
  });

  it('asks the session service the whole question, so a start that could not read the ended sessions lets none back in', async () => {
    const wasEnded = jest.fn((sid: string) =>
      Promise.resolve(sid === 'session-ended-before-start'),
    );
    const service = new ConsoleReachService(
      access as never,
      agents as never,
      permissionOver(agents),
      // Memory alone knows nothing here: the answer is the session's row.
      { isEnded: () => false, endedKnown: false, wasEnded } as never,
    );
    const session: IConsoleSession = {
      userId: 'user-ada',
      sid: 'session-ended-before-start',
      role: UserRoleTypes.Owner,
    };

    expect(await service.ended(session)).toBe(true);
    expect(await service.live(session)).toBe(false);
    expect(await service.admits(session, 'agent-a')).toBe(false);
    expect(
      await service.admits({ ...session, sid: 'session-live' }, 'agent-a'),
    ).toBe(true);
  });

  it('knows it without a wait, and already when the listeners are told: what a handshake asks last', async () => {
    const { service, sessions, kept, other, of } = await twoSessions();
    const seenByListener: boolean[] = [];
    service.onSessionsEnded(() =>
      seenByListener.push(service.knownEnded(of(other))),
    );
    expect(service.knownEnded(of(other))).toBe(false);

    await sessions.revokeAllForUser('user-ada', kept);

    expect(seenByListener).toEqual([true]);
    expect(service.knownEnded(of(other))).toBe(true);
    expect(service.knownEnded(of(kept))).toBe(false);
  });

  it('tells whoever holds sockets open which sessions ended, until they stop listening', async () => {
    const { service, sessions, kept, other } = await twoSessions();
    const told: string[][] = [];
    const stop = service.onSessionsEnded((ids) => told.push([...ids]));

    await sessions.revokeAllForUser('user-ada', kept);
    stop();
    await sessions.revokeAllForUser('user-ada');

    expect(told).toEqual([[other]]);
  });
});
