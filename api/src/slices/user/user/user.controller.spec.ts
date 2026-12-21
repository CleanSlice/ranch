import { ForbiddenException, NotFoundException } from '@nestjs/common';
import type { IUserGateway } from './domain';
import { refuseUserEdit, USER_EDIT_REFUSALS, UserRoleTypes } from './domain';
import { ROLES_METADATA_KEY } from '../auth/guards';
import { UserController } from './user.controller';
import { accessHarness } from '#/user/agentAccess/domain/__fixtures__/agentAccess';
import type { IAgentPinGateway } from '#/agent/pin/domain/agentPin.gateway';
import { sessionHarness } from '#/user/session/domain/__fixtures__/sessions';

/**
 * `PUT /users/:id` (CLEAN-232). The route admits an Admin, and until now an
 * Admin could set the Owner's password, or another Admin's, and sign in as
 * them. The rule: the Owner changes anyone; an Admin changes Users and their
 * own name, email and password; never the Owner's account or another
 * Admin's.
 */

const at = new Date('2026-09-17T10:00:00.000Z');
const account = (id: string, role: UserRoleTypes) => ({
  id,
  name: id,
  email: `${id}@ranch.test`,
  role,
  status: 'active' as const,
  createdAt: at,
  updatedAt: at,
});
const owner = account('user-owner', UserRoleTypes.Owner);
const ada = account('user-ada', UserRoleTypes.Admin);
const bob = account('user-bob', UserRoleTypes.Admin);
const jane = account('user-jane', UserRoleTypes.User);
const ROWS = [owner, ada, bob, jane];

function make() {
  const users = {
    findById: jest.fn((id: string) =>
      Promise.resolve(ROWS.find((u) => u.id === id) ?? null),
    ),
    update: jest.fn((id: string, patch: object) =>
      Promise.resolve({ ...ROWS.find((u) => u.id === id), ...patch }),
    ),
    create: jest.fn((data: object) => Promise.resolve({ ...jane, ...data })),
    findAll: jest.fn(() => Promise.resolve(ROWS)),
    delete: jest.fn(() => Promise.resolve()),
  };
  // The real access service over lists in memory, and the pins as a stub.
  const { service: access, gateway: lists } = accessHarness(['agent-1']);
  const pins = {
    pin: jest.fn().mockResolvedValue(true),
    unpin: jest.fn().mockResolvedValue(true),
    pinnedIds: jest.fn().mockResolvedValue(new Set()),
    removeUser: jest.fn().mockResolvedValue(undefined),
  };
  // The real session service over rows in memory (RANCH-79).
  const sessions = sessionHarness();
  return {
    controller: new UserController(
      users as unknown as IUserGateway,
      access,
      pins as unknown as IAgentPinGateway,
      sessions.service,
    ),
    users,
    access,
    lists,
    pins,
    sessions,
  };
}

const as = (who: { id: string; role: UserRoleTypes }) =>
  ({ user: { sub: who.id, email: '', roles: [who.role] } }) as never;

/** The same person, in the console session their token belongs to. */
const asIn = (who: { id: string; role: UserRoleTypes }, sid: string) =>
  ({ user: { sub: who.id, email: '', roles: [who.role], sid } }) as never;

const refusalOf = async (run: Promise<unknown>): Promise<string | null> => {
  try {
    await run;
    return null;
  } catch (e) {
    if (e instanceof ForbiddenException) return e.message;
    throw e;
  }
};

describe('PUT /users/:id — who may change which account', () => {
  it('an Admin changes a User, status included', async () => {
    const { controller, users } = make();
    await controller.update(
      jane.id,
      { name: 'Jane D.', status: 'disabled' },
      as(ada),
    );
    expect(users.update).toHaveBeenCalledWith(jane.id, {
      name: 'Jane D.',
      status: 'disabled',
    });
  });

  it.each([
    ['the password', { password: 'a-new-password' }],
    ['the email', { email: 'taken@over.test' }],
    ['the name', { name: 'Somebody Else' }],
    ['the status', { status: 'disabled' as const }],
  ])('an Admin does not change %s of the Owner', async (_what, dto) => {
    const { controller, users } = make();
    expect(await refusalOf(controller.update(owner.id, dto, as(ada)))).toBe(
      USER_EDIT_REFUSALS.owner,
    );
    expect(users.update).not.toHaveBeenCalled();
  });

  it('an Admin does not change another Admin', async () => {
    const { controller, users } = make();
    expect(
      await refusalOf(
        controller.update(bob.id, { password: 'a-new-password' }, as(ada)),
      ),
    ).toBe(USER_EDIT_REFUSALS.otherAdmin);
    expect(users.update).not.toHaveBeenCalled();
  });

  it('an Admin changes their own name, email and password', async () => {
    const { controller, users } = make();
    const dto = {
      name: 'Ada L.',
      email: 'ada@new.test',
      password: 'a-new-password',
    };
    await controller.update(ada.id, dto, as(ada));
    expect(users.update).toHaveBeenCalledWith(ada.id, dto);
  });

  it('but not their own status', async () => {
    const { controller, users } = make();
    expect(
      await refusalOf(
        controller.update(ada.id, { status: 'disabled' }, as(ada)),
      ),
    ).toBe(USER_EDIT_REFUSALS.ownStatus);
    expect(users.update).not.toHaveBeenCalled();
  });

  it('the Owner changes anyone', async () => {
    const { controller, users } = make();
    await controller.update(bob.id, { password: 'a-new-password' }, as(owner));
    await controller.update(jane.id, { status: 'disabled' }, as(owner));
    await controller.update(owner.id, { name: 'The Boss' }, as(owner));
    expect(users.update).toHaveBeenCalledTimes(3);
  });

  it('nobody changes the Owner’s status, the Owner included: the older rule stands', async () => {
    const { controller, users } = make();
    expect(
      await refusalOf(
        controller.update(owner.id, { status: 'disabled' }, as(owner)),
      ),
    ).toBe('The Owner account status cannot be changed');
    expect(users.update).not.toHaveBeenCalled();
  });

  it('answers 404 for an account that does not exist, before any rule', async () => {
    const { controller } = make();
    await expect(
      controller.update('user-nope', { name: 'X Y' }, as(ada)),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('a bearer that is not a person changes nobody', async () => {
    const { controller, users } = make();
    for (const req of [
      { user: { sub: 'agent:ranch', roles: [UserRoleTypes.Owner] } },
      { user: { sub: 'user-x', roles: [] } },
      {},
    ]) {
      expect(
        await refusalOf(
          controller.update(jane.id, { name: 'X Y' }, req as never),
        ),
      ).toBe(USER_EDIT_REFUSALS.notAllowed);
    }
    expect(users.update).not.toHaveBeenCalled();
  });

  it('each refusal is a sentence a person can act on', () => {
    for (const sentence of Object.values(USER_EDIT_REFUSALS)) {
      expect(sentence).toMatch(/^[A-Z].*\.$/);
      expect(sentence.length).toBeGreaterThan(30);
    }
  });
});

describe('the roles on the user routes', () => {
  const rolesOf = (handler: keyof UserController) =>
    (Reflect.getMetadata(
      ROLES_METADATA_KEY,
      UserController.prototype[handler],
    ) as UserRoleTypes[] | undefined) ??
    (Reflect.getMetadata(
      ROLES_METADATA_KEY,
      UserController,
    ) as UserRoleTypes[]);

  it('Admin for the list, the account and its creation and update; Owner for role and removal', () => {
    expect(rolesOf('findAll')).toEqual([UserRoleTypes.Admin]);
    expect(rolesOf('findById')).toEqual([UserRoleTypes.Admin]);
    expect(rolesOf('create')).toEqual([UserRoleTypes.Admin]);
    expect(rolesOf('update')).toEqual([UserRoleTypes.Admin]);
    expect(rolesOf('updateRole')).toEqual([UserRoleTypes.Owner]);
    expect(rolesOf('remove')).toEqual([UserRoleTypes.Owner]);
  });

  it('POST /users lets an Admin create an Admin, as before: only Owner is not assignable', async () => {
    const { controller, users } = make();
    await controller.create({
      name: 'New Admin',
      email: 'new@ranch.test',
      password: 'a-new-password',
      role: UserRoleTypes.Admin,
    });
    expect(users.create).toHaveBeenCalledWith(
      expect.objectContaining({ role: UserRoleTypes.Admin }),
      expect.objectContaining({ within: expect.any(Function) }),
    );
  });

  it('POST /users keeps the person who created the account as its creator (RANCH-86)', async () => {
    const { controller, users } = make();
    await controller.create(
      { name: 'New', email: 'new@ranch.test', password: 'a-new-password' },
      { user: { sub: 'user-admin', roles: [UserRoleTypes.Admin] } } as never,
    );
    expect(users.create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ createdById: 'user-admin' }),
    );
  });

  it('POST /users names no creator when no person is behind it (RANCH-86)', async () => {
    const { controller, users } = make();
    await controller.create({
      name: 'New',
      email: 'new@ranch.test',
      password: 'a-new-password',
    });
    expect(users.create).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ createdById: null }),
    );
  });
});

describe('agent access on the user routes (CLEAN-231)', () => {
  it('GET /users carries what each account’s agent access comes to', async () => {
    const { controller, lists } = make();
    lists.seed(jane.id, true, [{ agentId: 'agent-1', list: 'allowed' }]);
    lists.seed(bob.id, true, []);
    // Lists left on the Owner's account are ignored: the Owner reaches all.
    lists.seed(owner.id, true, []);

    const list = await controller.findAll();

    expect(list.map((u) => [u.id, u.agentAccess])).toEqual([
      [owner.id, { kind: 'all', needsReview: false }],
      [ada.id, { kind: 'all', needsReview: false }],
      [bob.id, { kind: 'none', needsReview: true }],
      [jane.id, { kind: 'only', needsReview: false }],
    ]);
    expect((await controller.findById(jane.id)).agentAccess).toEqual({
      kind: 'only',
      needsReview: false,
    });
  });

  it('DELETE /users/:id takes the account’s access lists and pins with it', async () => {
    const { controller, users, access, lists, pins } = make();
    lists.seed(jane.id, true, [{ agentId: 'agent-1', list: 'allowed' }]);

    await controller.remove(jane.id);

    expect(users.delete).toHaveBeenCalledWith(jane.id);
    expect(await access.outcome(jane.id)).toEqual({
      kind: 'all',
      needsReview: false,
    });
    expect(pins.removeUser).toHaveBeenCalledWith(jane.id);
  });

  it('and leaves all three alone when the account is the Owner’s', async () => {
    const { controller, users, pins } = make();
    await expect(controller.remove(owner.id)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(users.delete).not.toHaveBeenCalled();
    expect(pins.removeUser).not.toHaveBeenCalled();
  });
});

describe('refuseUserEdit', () => {
  const person = (who: { id: string; role: UserRoleTypes }) =>
    ({ kind: 'person', userId: who.id, role: who.role }) as const;

  it('a trusted party edits anyone', () => {
    for (const target of ROWS) {
      expect(
        refuseUserEdit({ kind: 'trusted' }, target, ['password']),
      ).toBeNull();
    }
  });

  it('a User edits nobody here, themselves included', () => {
    for (const target of ROWS) {
      expect(refuseUserEdit(person(jane), target, ['name'])).toBe(
        USER_EDIT_REFUSALS.notAllowed,
      );
    }
  });

  it('an account with a role that is not a person’s is not an Admin’s to change', () => {
    expect(
      refuseUserEdit(
        person(ada),
        { id: 'user-odd', role: UserRoleTypes.Agent },
        ['name'],
      ),
    ).toBe(USER_EDIT_REFUSALS.notAllowed);
  });

  it('an Admin’s own account is theirs whatever the fields, except the status', () => {
    expect(
      refuseUserEdit(person(ada), ada, ['name', 'email', 'password']),
    ).toBeNull();
    expect(refuseUserEdit(person(ada), ada, [])).toBeNull();
    expect(refuseUserEdit(person(ada), ada, ['name', 'status'])).toBe(
      USER_EDIT_REFUSALS.ownStatus,
    );
  });
});

/**
 * RANCH-79 (A7, FR-036). A new password, a disabling, a new role and a
 * deletion left every session of the account as it was: whoever held one
 * kept the account, with its old role, until the session ran out by itself.
 */
describe('the user routes — what a change does to the account’s sessions (RANCH-79)', () => {
  it('a password the Owner sets ends every session of that account, and none of the Owner’s', async () => {
    const { controller, sessions } = make();
    await sessions.open(jane.id, 'app');
    await sessions.open(jane.id, 'admin');
    const ownerSession = await sessions.open(owner.id);

    await controller.update(
      jane.id,
      { password: 'a new password' },
      asIn(owner, ownerSession),
    );

    expect(sessions.liveOf(jane.id)).toEqual([]);
    expect(sessions.liveOf(owner.id)).toEqual([ownerSession]);
  });

  it('a person who changes their own password keeps the session they did it in, and loses the others', async () => {
    const { controller, sessions } = make();
    const here = await sessions.open(ada.id, 'admin');
    const otherBrowser = await sessions.open(ada.id, 'admin');
    const otherConsole = await sessions.open(ada.id, 'app');

    await controller.update(
      ada.id,
      { password: 'a new password' },
      asIn(ada, here),
    );

    expect(sessions.liveOf(ada.id)).toEqual([here]);
    expect(sessions.service.isEnded(otherBrowser)).toBe(true);
    expect(sessions.service.isEnded(otherConsole)).toBe(true);
    expect(sessions.service.isEnded(here)).toBe(false);
  });

  it('disabling an account ends every session of it', async () => {
    const { controller, sessions } = make();
    await sessions.open(jane.id, 'app');
    await sessions.open(jane.id, 'app');

    await controller.update(jane.id, { status: 'disabled' }, as(ada));

    expect(sessions.liveOf(jane.id)).toEqual([]);
  });

  it('a new name or email ends nothing', async () => {
    const { controller, sessions } = make();
    const session = await sessions.open(jane.id, 'app');

    await controller.update(
      jane.id,
      { name: 'Jane Smith', email: 'jane.smith@example.com', status: 'active' },
      as(ada),
    );

    expect(sessions.liveOf(jane.id)).toEqual([session]);
  });

  it('a change that is refused ends nothing', async () => {
    const { controller, sessions } = make();
    const session = await sessions.open(bob.id);

    await expect(
      controller.update(bob.id, { password: 'a new password' }, as(ada)),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(sessions.liveOf(bob.id)).toEqual([session]);
  });

  it('a new role ends every session of the account: its tokens carry the old one', async () => {
    const { controller, sessions } = make();
    await sessions.open(bob.id, 'admin');
    await sessions.open(bob.id, 'app');

    await controller.updateRole(bob.id, { role: UserRoleTypes.User });

    expect(sessions.liveOf(bob.id)).toEqual([]);
  });

  it('the role it already has ends nothing', async () => {
    const { controller, sessions } = make();
    const session = await sessions.open(bob.id);

    await controller.updateRole(bob.id, { role: UserRoleTypes.Admin });

    expect(sessions.liveOf(bob.id)).toEqual([session]);
  });

  it('removing an account ends every session of it', async () => {
    const { controller, sessions } = make();
    const first = await sessions.open(jane.id, 'app');
    const second = await sessions.open(jane.id, 'admin');

    await controller.remove(jane.id);

    expect(sessions.liveOf(jane.id)).toEqual([]);
    expect(sessions.service.isEnded(first)).toBe(true);
    expect(sessions.service.isEnded(second)).toBe(true);
  });
});
