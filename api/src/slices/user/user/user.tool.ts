import { Injectable, Logger } from '@nestjs/common';
import { Request } from 'express';
import { z } from 'zod';
import { Tool, ToolAudience, ToolTopics } from '#mcp';
import {
  callerIsOperator,
  callerPerson,
  callerSessionId,
  CONFIRM_SENTENCE,
  confirmed,
  err,
  ok,
  requireOperator,
  requireOwner,
  stripSecrets,
  type ToolResult,
} from '#/mcp/tooling';
import type { IConditionallyListedTool } from '#/mcp/interfaces/conditional-listing.interface';
import type { IAuthTokenPayload } from '#/user/auth/domain';
import {
  ASSIGNABLE_USER_ROLES,
  IUserGateway,
  refuseUserEdit,
  USER_EDIT_REFUSALS,
  UserRoleTypes,
  type IUpdateUserData,
  type IUserData,
  type UserStatusTypes,
} from './domain';
import { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';
import { IAgentPinGateway } from '#/agent/pin/domain/agentPin.gateway';
import { PASSWORD_MAX_LENGTH } from '#/user/auth/domain/passwordHash';
import { SessionService } from '#/user/session/domain/session.service';
import { clientKeyRefusal } from '#/user/mcpConnection/domain/clientKeyLimits';

type AuthedRequest = Request & { user?: IAuthTokenPayload };

/** What `CreateUserDto` / `UpdateUserDto` validate, expressed for the model. */
const nameSchema = z.string().min(2).describe('Display name, at least 2 chars');
const emailSchema = z.string().email().describe('Login email');
const passwordSchema = z
  .string()
  .min(8)
  .max(PASSWORD_MAX_LENGTH)
  .describe('Initial password, at least 8 chars — it is never shown again');
const statusSchema = z
  .enum(['active', 'invited', 'disabled'])
  .describe('Account status');
/** Owner is deliberately not assignable — it exists once, created via /init. */
const roleSchema = z
  .enum([UserRoleTypes.Admin, UserRoleTypes.User])
  .describe(`Role to assign: ${ASSIGNABLE_USER_ROLES.join(' or ')}`);

/** Fields that never leave a user row through a tool (FR-004). */
const USER_SECRET_KEYS = ['password', 'passwordHash'] as const;

/**
 * The Users page of the console from the chat (CLEAN-109). Every call goes
 * through `IUserGateway`, the gateway `UserController` injects, so hashing,
 * email normalisation and the role whitelist stay where they are.
 *
 * The controller's rules are mirrored, not re-derived: the Owner account
 * cannot be removed, re-roled or have its status changed, and the role
 * endpoint only accepts Admin or User. Where the controller answers 403 the
 * tool answers with the same sentence plus the next move, because a model
 * that reads a bare "forbidden" wastes a turn guessing why.
 *
 * Passwords go IN through a tool and never come OUT: a result lands in a
 * model's context and from there in a transcript, so rows are stripped of
 * `password` / `passwordHash` even though the gateway's mapper already omits
 * them — the mapper is one refactor away from not doing so.
 *
 * Audience `admin`, as the controller's `@Roles(Admin)`. Changing a role and
 * removing an account are `owner`, as the controller's `@Roles(Owner)` on
 * those two routes (CLEAN-232).
 */
@ToolAudience('admin')
@Injectable()
export class UserTool implements IConditionallyListedTool {
  private readonly logger = new Logger(UserTool.name);

  constructor(
    private readonly users: IUserGateway,
    private readonly access: AgentAccessService,
    private readonly pins: IAgentPinGateway,
    private readonly sessions: SessionService,
  ) {}

  async isListedForRequest(httpRequest: Request): Promise<boolean> {
    return Promise.resolve(callerIsOperator(httpRequest));
  }

  @Tool({
    name: 'list_users',
    topic: ToolTopics.UsersKeys,
    effect: 'read',
    title: 'List users',
    template: 'List the users of this Ranch',
    description:
      'Every user account of this Ranch: id, name, email, role, status ' +
      'and origin — self (signed up through the app), admin (created by an ' +
      'Owner or Admin; createdBy names who, when known) or setup (the Owner ' +
      'made at installation). ' +
      'Never a password. Read this to turn an email the person said into ' +
      'the id the other user tools take.',
  })
  async listUsers(
    _args: Record<string, never>,
    _context: unknown,
    httpRequest: AuthedRequest,
  ): Promise<ToolResult> {
    requireOperator(httpRequest);
    const rows = await this.users.findAll();
    return ok({ users: rows.map(publicUser) });
  }

  @Tool({
    name: 'get_user',
    topic: ToolTopics.UsersKeys,
    effect: 'read',
    title: 'Show a user',
    template: 'Show the user «email»',
    description:
      'One user account by id: name, email, role, status, origin (self, ' +
      'admin or setup), who created it (createdBy) and timestamps, ' +
      'never a password. Takes the user id — list_users turns an email into ' +
      'one.',
    parameters: z.object({
      userId: z.string().describe('User id, e.g. user-… (list_users has them)'),
    }),
  })
  async getUser(
    { userId }: { userId: string },
    _context: unknown,
    httpRequest: AuthedRequest,
  ): Promise<ToolResult> {
    requireOperator(httpRequest);
    const user = await this.users.findById(userId);
    if (!user) return notFound(userId);
    return ok(publicUser(user));
  }

  @Tool({
    name: 'create_user',
    topic: ToolTopics.UsersKeys,
    effect: 'write',
    title: 'Create a user',
    template: 'Create a user «name» with email «email» and password «password»',
    description:
      'Create a user account with the password the person chose, as the ' +
      'console does (there is no invitation email). Role defaults to User; ' +
      'Admin is the other option — Owner exists once and cannot be created. ' +
      'The result is the new account without the password; the person must ' +
      'pass it on themselves, it is never shown again. When the person is ' +
      'an Admin limited to some agents, the new account reaches only the ' +
      'agents they can see and only the Owner can give it more: the result ' +
      'says so, repeat it.',
    parameters: z.object({
      name: nameSchema,
      email: emailSchema,
      password: passwordSchema,
      role: roleSchema.optional(),
    }),
  })
  async createUser(
    {
      name,
      email,
      password,
      role,
    }: { name: string; email: string; password: string; role?: UserRoleTypes },
    _context: unknown,
    httpRequest: AuthedRequest,
  ): Promise<ToolResult> {
    requireOperator(httpRequest);
    // A new account is a new way in, made with a password: not for a call
    // that arrived with a client key (RANCH-121, `clientKeyLimits.ts`).
    const viaKey = clientKeyRefusal(httpRequest);
    if (viaKey) return ok(viaKey);
    // The same rule as POST /users (RANCH-8, FR-001, FR-004): a limited
    // Admin's new account gets a copy of the Admin's lists, in the
    // transaction that creates it.
    const person = callerPerson(httpRequest);
    const editor = person
      ? ({ kind: 'person', ...person } as const)
      : ({ kind: 'trusted' } as const);
    let seeded = false;
    const user = await this.users.create(
      { name, email, password, role },
      {
        within: async (tx, created) => {
          seeded = await this.access.seedCreated(tx, editor, created);
        },
        // The person the agent acts for is the creator (RANCH-86).
        createdById: person?.userId ?? null,
      },
    );
    // Log who was created, never with what — the API log is not a vault.
    this.logger.log(`User created through MCP: id=${user.id} email=${email}`);
    const handOver =
      'The password is not repeated here; the person hands it over.';
    if (!seeded) {
      return ok({ ok: true, user: publicUser(user), note: handOver });
    }
    // Said before the person relies on it (FR-005a): what the account
    // reaches, never which agents or how many.
    const agentAccess = await this.access.outcome(user.id);
    const reach =
      agentAccess.kind === 'none'
        ? 'This account reaches no agent yet, as you reach none.'
        : 'This account reaches only the agents you can see.';
    return ok({
      ok: true,
      user: publicUser(user),
      agentAccess,
      note: `${handOver} ${reach} Only the Owner can give it more.`,
    });
  }

  @Tool({
    name: 'update_user',
    topic: ToolTopics.UsersKeys,
    effect: 'write',
    title: 'Update a user',
    template: 'Change the user «email»: «what to change»',
    description:
      "Change a user's name, email, password or status (active, invited, " +
      'disabled). Pass only the fields to change. The role is not changed ' +
      'here — use set_user_role. The Owner account cannot be disabled or ' +
      'otherwise re-statused. An Admin can change accounts with the User ' +
      'role and their own name, email and password; the Owner account and ' +
      "another Admin's are for the Owner to change. A new password signs " +
      'the account out everywhere, except in the session of a person who ' +
      'changed their own; disabling it signs it out everywhere. Say so ' +
      'before you change either. Returns the updated account, never a ' +
      'password.',
    parameters: z.object({
      userId: z.string().describe('User id (list_users has them)'),
      name: nameSchema.optional(),
      email: emailSchema.optional(),
      password: passwordSchema.optional().describe('New password, 8+ chars'),
      status: statusSchema.optional(),
    }),
  })
  async updateUser(
    {
      userId,
      name,
      email,
      password,
      status,
    }: {
      userId: string;
      name?: string;
      email?: string;
      password?: string;
      status?: UserStatusTypes;
    },
    _context: unknown,
    httpRequest: AuthedRequest,
  ): Promise<ToolResult> {
    requireOperator(httpRequest);
    // A password or an email is how an account is signed in to; a client
    // key changes neither, its own account's included (RANCH-121). Nor does
    // it switch an account back on: that opens a way in as much as a new
    // password does. A name, and disabling an account, stay open to it.
    if (
      password !== undefined ||
      email !== undefined ||
      (status !== undefined && status !== 'disabled')
    ) {
      const viaKey = clientKeyRefusal(httpRequest);
      if (viaKey) return ok(viaKey);
    }
    const target = await this.users.findById(userId);
    if (!target) return notFound(userId);
    // Who may change whom, the same function as UserController.update
    // (CLEAN-232): an Admin edits Users and their own name, email and
    // password, never the Owner or another Admin. The editor is the person
    // the call is made for; the agent acting for itself is trusted.
    const person = callerPerson(httpRequest);
    const editor = person
      ? ({ kind: 'person', ...person } as const)
      : ({ kind: 'trusted' } as const);
    const refusal = refuseUserEdit(
      editor,
      target,
      (
        [
          ['name', name],
          ['email', email],
          ['password', password],
          ['status', status],
        ] as const
      )
        .filter(([, value]) => value !== undefined)
        .map(([field]) => field),
    );
    if (refusal) return err(refusal);
    // Same rule as UserController.update (RANCH-8, FR-003): no new sign-in
    // on an account that reaches beyond a limited Admin.
    if (
      (password !== undefined || email !== undefined) &&
      (await this.access.reachesBeyond(editor, target.id))
    ) {
      return err(USER_EDIT_REFUSALS.reachesBeyond);
    }
    // Same rule as UserController.update: the Owner's status is not for
    // changing, since a disabled Owner locks the Ranch.
    if (status !== undefined && target.role === UserRoleTypes.Owner) {
      return err(
        'The Owner account status cannot be changed. Its name, email or ' +
          'password can — call again without status.',
      );
    }
    const patch: IUpdateUserData = {
      ...(name !== undefined && { name }),
      ...(email !== undefined && { email }),
      ...(password !== undefined && { password }),
      ...(status !== undefined && { status }),
    };
    if (Object.keys(patch).length === 0) {
      return err(
        'Nothing to change — pass at least one of name, email, password, status.',
      );
    }
    const user = await this.users.update(userId, patch);
    // As UserController.update (RANCH-8, FR-009): what it holds open closes.
    if (status === 'disabled') this.access.accountDisabled(userId);
    // And the same rule for its sessions, from the same method (RANCH-79).
    // The session kept for a person who changed their own password is the
    // one their message came from.
    await this.sessions.endAfterAccountChange({
      userId,
      password: Boolean(password),
      disabled: status === 'disabled',
      by: person
        ? {
            userId: person.userId,
            sessionId: callerSessionId(httpRequest) ?? undefined,
          }
        : null,
    });
    this.logger.log(
      `User updated through MCP: id=${userId} fields=${Object.keys(patch).join(',')}`,
    );
    return ok({ ok: true, user: publicUser(user) });
  }

  @ToolAudience('owner')
  @Tool({
    name: 'set_user_role',
    topic: ToolTopics.UsersKeys,
    effect: 'write',
    title: "Set a user's role",
    template: 'Make «email» an «admin|user»',
    destructive: true,
    description:
      "Change a user's role to Admin or User. Owner is not assignable: it " +
      'exists once and the Owner account itself cannot be re-roled. Demoting ' +
      'an Admin to User takes away their console access to agents and ' +
      'users, so it counts as destructive. Either way the account is signed ' +
      'out everywhere and holds the new role from its next sign-in. Takes ' +
      'the user id (list_users). ' +
      CONFIRM_SENTENCE,
    parameters: z.object({
      userId: z.string().describe('User id (list_users has them)'),
      role: roleSchema,
      confirm: z
        .boolean()
        .describe('Set true only after the person confirmed in the chat.'),
    }),
  })
  async setUserRole(
    args: { userId: string; role: UserRoleTypes; confirm?: boolean },
    _context: unknown,
    httpRequest: AuthedRequest,
  ): Promise<ToolResult> {
    requireOwner(httpRequest);
    const { userId, role } = args;
    const target = await this.users.findById(userId);
    if (!target) return notFound(userId);
    // Same rule as UserController.updateRole, which is Owner-only like this
    // tool.
    if (target.role === UserRoleTypes.Owner) {
      return err(
        `The Owner role cannot be changed — «${target.email}» stays Owner.`,
      );
    }
    if (!(ASSIGNABLE_USER_ROLES as readonly string[]).includes(role)) {
      return err(
        `Role must be one of ${ASSIGNABLE_USER_ROLES.join(', ')}; Owner is not assignable.`,
      );
    }
    if (target.role === role) {
      return ok({
        ok: true,
        user: publicUser(target),
        note: `«${target.email}» already has the role ${role}; nothing changed.`,
      });
    }
    const refusal = confirmed(
      args,
      `make «${target.email}» a ${role} (currently ${target.role})`,
    );
    if (refusal) return refusal;
    const user = await this.users.update(userId, { role });
    // As UserController.updateRole (RANCH-79): no session goes on with a
    // token that carries the old role.
    await this.sessions.endAfterAccountChange({ userId, role: true });
    this.logger.log(
      `User role set through MCP: id=${userId} ${target.role}->${role}`,
    );
    return ok({ ok: true, user: publicUser(user) });
  }

  @ToolAudience('owner')
  @Tool({
    name: 'delete_user',
    topic: ToolTopics.UsersKeys,
    effect: 'write',
    title: 'Remove a user',
    template: 'Remove the user «email»',
    destructive: true,
    description:
      'Remove a user account for good: their sessions stop working and the ' +
      'row is gone — there is no undo, only creating them again. The Owner ' +
      'account cannot be removed. Takes the user id (list_users). ' +
      CONFIRM_SENTENCE,
    parameters: z.object({
      userId: z.string().describe('User id (list_users has them)'),
      confirm: z
        .boolean()
        .describe('Set true only after the person confirmed in the chat.'),
    }),
  })
  async deleteUser(
    args: { userId: string; confirm?: boolean },
    _context: unknown,
    httpRequest: AuthedRequest,
  ): Promise<ToolResult> {
    requireOwner(httpRequest);
    const { userId } = args;
    const target = await this.users.findById(userId);
    if (!target) return notFound(userId);
    // Same rule as UserController.remove: the Owner is the one account a
    // Ranch cannot be without.
    if (target.role === UserRoleTypes.Owner) {
      return err(
        `The Owner account cannot be removed — «${target.email}» stays.`,
      );
    }
    const refusal = confirmed(
      args,
      `remove the user «${target.email}» (${target.name}, ${target.role}) — this cannot be undone`,
    );
    if (refusal) return refusal;
    // As UserController.remove (RANCH-79): its sessions end, which is what
    // this tool's description always said. Before the account goes, so a
    // failure leaves something to remove again, and once more after it for
    // a sign-in that slipped in between.
    await this.sessions.endAfterAccountChange({ userId, removed: true });
    await this.users.delete(userId);
    await this.sessions.endAfterAccountChange({ userId, removed: true });
    // As UserController.remove: the access lists and pins go with the
    // account (CLEAN-231).
    await this.access.removeUser(userId);
    await this.pins.removeUser(userId);
    this.logger.log(`User removed through MCP: id=${userId}`);
    return ok({
      ok: true,
      removed: { id: target.id, email: target.email, name: target.name },
    });
  }
}

/**
 * The row as the console shows it. `IUserData` carries no password today;
 * the strip is there so a mapper change can never turn a listing into a
 * hash dump (FR-004).
 */
function publicUser(user: IUserData) {
  return stripSecrets(user, USER_SECRET_KEYS);
}

function notFound(userId: string): ToolResult {
  return ok({
    error: `User ${userId} not found — call list_users to find the id`,
  });
}
