import { UserRoleTypes } from '#/user/user/domain';
import { permissionOver } from '#/agent/agent/domain/__fixtures__/agentPermission';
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
