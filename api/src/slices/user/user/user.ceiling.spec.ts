import { ForbiddenException } from '@nestjs/common';
import type { Request } from 'express';
import type { IUserGateway } from './domain';
import { USER_EDIT_REFUSALS, UserRoleTypes } from './domain';
import { UserController } from './user.controller';
import { UserTool } from './user.tool';
import { asPerson, asTrustedAgent } from '#/mcp/testing';
import {
  MemoryAgentAccessGateway,
  usersGateway,
} from '#/user/agentAccess/domain/__fixtures__/agentAccess';
import { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';
import type { IAgentPinGateway } from '#/agent/pin/domain/agentPin.gateway';

/**
 * RANCH-8, audit §1 (`user/user:limited-admin-creates-unlimited-account`) and
 * owner decision C10: an Admin never hands out more than their own ceiling.
 *
 * The audit's reproduction: an Admin limited to agent A created an Admin
 * with empty lists, which reached every ordinary agent, and set the password
 * of a User who reached agent B. Both doors are checked here as the console
 * route and as the tool, which must answer identically (FR-004).
 *
 * Agents A, B, C. `lim` is an Admin limited to A; `open` is an Admin with no
 * lists; `wide` is a User with no lists (A, B, C); `narrow` a User limited
 * to A.
 */

const at = new Date('2026-12-01T10:00:00.000Z');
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
const lim = account('user-lim', UserRoleTypes.Admin);
const open = account('user-open', UserRoleTypes.Admin);
const wide = account('user-wide', UserRoleTypes.User);
const narrow = account('user-narrow', UserRoleTypes.User);

function stack() {
  const rows = [owner, lim, open, wide, narrow];
  const lists = new MemoryAgentAccessGateway(['A', 'B', 'C']);
  lists.seed(lim.id, true, [{ agentId: 'A', list: 'allowed' }]);
  lists.seed(narrow.id, true, [{ agentId: 'A', list: 'allowed' }]);
  const access = new AgentAccessService(lists, usersGateway(rows));
  let next = 0;
  const users = {
    findAll: jest.fn(() => Promise.resolve(rows)),
    findById: jest.fn((id: string) =>
      Promise.resolve(rows.find((u) => u.id === id) ?? null),
    ),
    // As the Prisma gateway does: the row, then `within` in the same
    // transaction, before anything is returned.
    create: jest.fn(
      async (
        data: { name: string; email: string; role?: UserRoleTypes },
        opts?: {
          within?: (
            tx: unknown,
            user: { id: string; role: UserRoleTypes },
          ) => Promise<void>;
        },
      ) => {
        const user = {
          ...account(`user-new-${++next}`, data.role ?? UserRoleTypes.User),
          name: data.name,
          email: data.email,
        };
        rows.push(user);
        await opts?.within?.({ tx: true }, user);
        return user;
      },
    ),
    update: jest.fn((id: string, patch: object) =>
      Promise.resolve({ ...rows.find((u) => u.id === id), ...patch }),
    ),
    delete: jest.fn(() => Promise.resolve()),
  };
  const pins = {
    removeUser: jest.fn().mockResolvedValue(undefined),
  } as unknown as IAgentPinGateway;
  const gateway = users as unknown as IUserGateway;
  return {
    access,
    lists,
    users,
    controller: new UserController(gateway, access, pins),
    tool: new UserTool(gateway, access, pins),
  };
}

const bearer = (who: { id: string; role: UserRoleTypes }) =>
  ({ user: { sub: who.id, email: '', roles: [who.role] } }) as never;

/** The Ranch assistant answering `who`. */
const asking = (who: { id: string; role: UserRoleTypes }) =>
  asPerson(
    {
      user: { sub: 'agent:ranch', email: '', roles: [UserRoleTypes.Owner] },
    } as unknown as Request,
    who.role,
    who.id,
  );

const textOf = (result: { content: { text: string }[] }) =>
  result.content[0].text;

const NEW_ADMIN = {
  name: 'Shadow Admin',
  email: 'shadow@ranch.test',
  password: 'shadow-pass-1',
  role: UserRoleTypes.Admin,
};

describe('POST /users and create_user by a limited Admin (FR-001, FR-004)', () => {
  it('the route creates the account with the creator’s ceiling, and says so', async () => {
    const { controller, access } = stack();
    const created = await controller.create(NEW_ADMIN, bearer(lim));
    expect(created.agentAccess).toEqual({ kind: 'only', needsReview: false });
    const shadow = { userId: created.id, role: UserRoleTypes.Admin };
    expect(await access.reaches(shadow, 'A')).toBe(true);
    expect(await access.reaches(shadow, 'B')).toBe(false);
    expect(await access.reaches(shadow, 'C')).toBe(false);
  });

  it('the tool does the same and says only the Owner can give more (FR-005a)', async () => {
    const { tool, access } = stack();
    const result = await tool.createUser(NEW_ADMIN, null, asking(lim));
    const body = JSON.parse(textOf(result)) as {
      user: { id: string };
      agentAccess: { kind: string };
      note: string;
    };
    expect(body.agentAccess).toEqual({ kind: 'only', needsReview: false });
    expect(body.note).toBe(
      'The password is not repeated here; the person hands it over. This ' +
        'account reaches only the agents you can see. Only the Owner can ' +
        'give it more.',
    );
    expect(
      await access.reaches(
        { userId: body.user.id, role: UserRoleTypes.Admin },
        'B',
      ),
    ).toBe(false);
  });

  it('a creator who reaches nothing creates an account that reaches nothing, and the note says so', async () => {
    const { tool, lists } = stack();
    lists.seed(lim.id, true, []);
    const body = JSON.parse(
      textOf(await tool.createUser(NEW_ADMIN, null, asking(lim))),
    ) as { agentAccess: { kind: string }; note: string };
    expect(body.agentAccess.kind).toBe('none');
    expect(body.note).toContain(
      'This account reaches no agent yet, as you reach none. Only the Owner ' +
        'can give it more.',
    );
    expect(body.note).not.toMatch(/\bA\b|\b1\b/);
  });

  it('the Owner and an Admin with no lists create accounts as before (FR-002)', async () => {
    const { controller, tool } = stack();
    for (const who of [owner, open]) {
      const created = await controller.create(NEW_ADMIN, bearer(who));
      expect(created.agentAccess).toEqual({ kind: 'all', needsReview: false });
      const body = JSON.parse(
        textOf(await tool.createUser(NEW_ADMIN, null, asking(who))),
      ) as Record<string, unknown>;
      expect(body.note).toBe(
        'The password is not repeated here; the person hands it over.',
      );
      expect(body.agentAccess).toBeUndefined();
    }
    const trusted = asTrustedAgent({
      user: { sub: 'agent:ranch', email: '', roles: [UserRoleTypes.Owner] },
    } as unknown as Request);
    const body = JSON.parse(
      textOf(await tool.createUser(NEW_ADMIN, null, trusted)),
    ) as Record<string, unknown>;
    expect(body.agentAccess).toBeUndefined();
  });
});

describe('PUT /users/:id and update_user: a wider account’s sign-in (FR-003, FR-004)', () => {
  it('refuses a new password or email on a User who reaches beyond the Admin, and changes nothing', async () => {
    const { controller, tool, users } = stack();
    for (const patch of [
      { password: 'takeover-pass-1' },
      { email: 'mine@ranch.test' },
    ]) {
      await expect(
        controller.update(wide.id, patch, bearer(lim)),
      ).rejects.toThrow(
        new ForbiddenException(USER_EDIT_REFUSALS.reachesBeyond),
      );
      const result = await tool.updateUser(
        { userId: wide.id, ...patch },
        null,
        asking(lim),
      );
      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(USER_EDIT_REFUSALS.reachesBeyond);
    }
    expect(users.update).not.toHaveBeenCalled();
  });

  it('the refusal names no agent and no count', () => {
    expect(USER_EDIT_REFUSALS.reachesBeyond).toBe(
      'This account reaches agents outside your view, so you cannot change ' +
        'its password or sign-in email. Ask the Owner.',
    );
  });

  it('lets the name and the status of that User change: they hand nobody a sign-in', async () => {
    const { controller, users } = stack();
    await controller.update(wide.id, { name: 'Wide' }, bearer(lim));
    expect(users.update).toHaveBeenCalledWith(wide.id, { name: 'Wide' });
  });

  it('lets the password of a User within the ceiling change, as today', async () => {
    const { controller, tool, users } = stack();
    await controller.update(narrow.id, { password: 'new-pass-1' }, bearer(lim));
    const result = await tool.updateUser(
      { userId: narrow.id, password: 'new-pass-2' },
      null,
      asking(lim),
    );
    expect(result.isError).toBeUndefined();
    expect(users.update).toHaveBeenCalledTimes(2);
  });

  it('the Owner and an Admin with no lists keep every power over the wider User', async () => {
    const { controller, users } = stack();
    await controller.update(wide.id, { password: 'p-owner-1' }, bearer(owner));
    await controller.update(wide.id, { password: 'p-open-1' }, bearer(open));
    expect(users.update).toHaveBeenCalledTimes(2);
  });
});

describe('disabling an account closes what it holds open (FR-009)', () => {
  it('the route and the tool tell the access lists, which tell the chat hub', async () => {
    const { controller, tool, access } = stack();
    const closed: string[] = [];
    access.onDisabled((id) => closed.push(id));
    await controller.update(narrow.id, { status: 'disabled' }, bearer(owner));
    await tool.updateUser(
      { userId: wide.id, status: 'disabled' },
      null,
      asking(owner),
    );
    await controller.update(narrow.id, { status: 'active' }, bearer(owner));
    expect(closed).toEqual([narrow.id, wide.id]);
  });
});
