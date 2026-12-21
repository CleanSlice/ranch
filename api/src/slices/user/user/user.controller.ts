import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Req,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import {
  IUserGateway,
  refuseUserEdit,
  USER_EDIT_REFUSALS,
  UserRoleTypes,
  type IUserData,
  type IUserEditor,
  type UserEditFields,
} from './domain';
import {
  CreateUserDto,
  UpdateUserDto,
  UpdateUserRoleDto,
  UserDto,
} from './dtos';
import { AgentAccessService } from '#/user/agentAccess/domain/agentAccess.service';
import { IAgentPinGateway } from '#/agent/pin/domain/agentPin.gateway';
import { SessionService } from '#/user/session/domain/session.service';
import { JwtAuthGuard, Roles, RolesGuard } from '../auth/guards';
import {
  highestPersonRole,
  type IAuthTokenPayload,
} from '../auth/domain/auth.types';

const EDITABLE_FIELDS: readonly UserEditFields[] = [
  'name',
  'email',
  'password',
  'status',
];

/**
 * The person behind a console request, as the account rule reads them. A
 * bearer that is not a person (an agent runtime's token never gets this far,
 * the role guard refuses it) edits nothing.
 */
function editorOf(req: { user?: IAuthTokenPayload } | undefined): IUserEditor {
  const sub = typeof req?.user?.sub === 'string' ? req.user.sub : '';
  const role = sub.startsWith('agent:')
    ? null
    : highestPersonRole(req?.user?.roles);
  return { kind: 'person', userId: sub, role: role ?? UserRoleTypes.Agent };
}

@ApiTags('users')
@ApiBearerAuth()
@Controller('users')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(UserRoleTypes.Admin)
export class UserController {
  constructor(
    private userGateway: IUserGateway,
    private access: AgentAccessService,
    private pins: IAgentPinGateway,
    private sessions: SessionService,
  ) {}

  /**
   * Accounts as a response carries them: with what each one's agent access
   * comes to (CLEAN-231). One read for the whole list.
   */
  private async present(users: IUserData[]): Promise<UserDto[]> {
    const summaries = await this.access.summaries(users);
    return users.map((user) => ({
      ...user,
      agentAccess: summaries.get(user.id) ?? {
        kind: 'all',
        needsReview: false,
      },
    }));
  }

  private async presentOne(user: IUserData): Promise<UserDto> {
    return (await this.present([user]))[0];
  }

  @Get()
  @ApiOperation({
    summary:
      'List all users, each with what its agent access comes to (`agentAccess`).',
  })
  @ApiOkResponse({ type: UserDto, isArray: true })
  async findAll() {
    return this.present(await this.userGateway.findAll());
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get user by ID' })
  @ApiOkResponse({ type: UserDto })
  async findById(@Param('id') id: string) {
    const user = await this.userGateway.findById(id);
    if (!user) throw new NotFoundException('User not found');
    return this.presentOne(user);
  }

  @Post()
  @ApiOperation({
    summary:
      'Create a user (admin sets the password). An Admin whose agent access is limited creates an account limited the same way: it gets a copy of the creator’s lists, and only the Owner can widen it (`agentAccess` says what it reaches).',
  })
  @ApiOkResponse({ type: UserDto })
  async create(
    @Body() dto: CreateUserDto,
    @Req() req?: Request & { user?: IAuthTokenPayload },
  ) {
    const editor = editorOf(req);
    // A limited Admin's new account gets the Admin's ceiling in the same
    // transaction (RANCH-8, FR-001): with empty lists it would reach every
    // agent, and the Admin would manage them all through it.
    const user = await this.userGateway.create(dto, {
      within: (tx, created) => this.access.seedCreated(tx, editor, created),
      // Kept as the account's creator (RANCH-86).
      createdById:
        editor.kind === 'person' &&
        editor.role !== UserRoleTypes.Agent &&
        editor.userId
          ? editor.userId
          : null,
    });
    return this.presentOne(user);
  }

  @Put(':id')
  @ApiOperation({
    summary:
      'Update user (name, email, password, status). Use /role to change the role. The Owner may change any account; an Admin may change accounts with the User role, and the name, email and password of their own, never the Owner or another Admin (403). A new password ends every session of the account, except the one it was changed in when the person changed their own; disabling the account ends all of them.',
  })
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateUserDto,
    @Req() req: Request & { user?: IAuthTokenPayload },
  ) {
    const target = await this.getTargetOrThrow(id);
    // Who may change whom (CLEAN-232): an Admin edits Users and their own
    // name, email and password, never the Owner or another Admin. A new
    // password on either of those would be that person's role.
    const editor = editorOf(req);
    const refusal = refuseUserEdit(
      editor,
      target,
      EDITABLE_FIELDS.filter((field) => dto[field] !== undefined),
    );
    if (refusal) throw new ForbiddenException(refusal);
    // A limited Admin who set the password or sign-in email of an account
    // that reaches beyond them would sign in as it (RANCH-8, FR-003).
    if (
      (dto.password !== undefined || dto.email !== undefined) &&
      (await this.access.reachesBeyond(editor, target.id))
    ) {
      throw new ForbiddenException(USER_EDIT_REFUSALS.reachesBeyond);
    }
    if (dto.status !== undefined && target.role === UserRoleTypes.Owner) {
      throw new ForbiddenException(
        'The Owner account status cannot be changed',
      );
    }
    const updated = await this.userGateway.update(id, dto);
    // A disabled account's open chat sockets close now; its console token
    // is refused on the chat paths from the next request (RANCH-8, FR-009).
    if (dto.status === 'disabled') this.access.accountDisabled(target.id);
    // And its sessions end, as they do for a new password: all of them, or
    // all but the one a person changed their own password in (RANCH-79).
    await this.sessions.endAfterAccountChange({
      userId: target.id,
      password: Boolean(dto.password),
      disabled: dto.status === 'disabled',
      by: {
        userId: editor.kind === 'person' ? editor.userId : '',
        sessionId: req?.user?.sid,
      },
    });
    return this.presentOne(updated);
  }

  @Put(':id/role')
  @Roles(UserRoleTypes.Owner)
  @ApiOperation({
    summary:
      "Set the user's role. Owner only. A role that differs from the one the account has ends every session of the account: it signs in again and holds the new role from then on.",
  })
  async updateRole(@Param('id') id: string, @Body() dto: UpdateUserRoleDto) {
    const target = await this.getTargetOrThrow(id);
    if (target.role === UserRoleTypes.Owner) {
      throw new ForbiddenException('The Owner role cannot be changed');
    }
    const updated = await this.userGateway.update(id, { role: dto.role });
    // An access token carries the role it was signed with (RANCH-79): the
    // sessions of the account end, so none of them goes on with the old one.
    await this.sessions.endAfterAccountChange({
      userId: target.id,
      role: updated.role !== target.role,
    });
    return this.presentOne(updated);
  }

  @Delete(':id')
  @Roles(UserRoleTypes.Owner)
  @ApiOperation({
    summary: 'Remove user. Owner only. Every session of the account ends.',
  })
  async remove(@Param('id') id: string) {
    const target = await this.getTargetOrThrow(id);
    if (target.role === UserRoleTypes.Owner) {
      throw new ForbiddenException('The Owner account cannot be removed');
    }
    // Its sessions end before the account goes (RANCH-79): the rows name
    // the account by a bare id, so they outlive it, and so would every
    // access token it holds. Before, so that a failure here leaves an
    // account that can be removed again, not a removed account whose
    // sessions nobody can reach any more.
    await this.sessions.endAfterAccountChange({ userId: id, removed: true });
    await this.userGateway.delete(id);
    // And once more for a sign-in that slipped in between the two.
    await this.sessions.endAfterAccountChange({ userId: id, removed: true });
    // The account's access lists and pins go with it (CLEAN-231). `userId`
    // is a bare id on those rows, so nothing cascades for us.
    await this.access.removeUser(id);
    await this.pins.removeUser(id);
  }

  private async getTargetOrThrow(id: string) {
    const user = await this.userGateway.findById(id);
    if (!user) throw new NotFoundException('User not found');
    return user;
  }
}
