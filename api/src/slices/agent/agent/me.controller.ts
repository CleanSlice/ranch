import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Post,
  Req,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { Roles } from '#/user/auth/guards';
import { accessCallerOf } from '#/user/agentAccess/guards/agentAccess.guard';
import { IUserGateway, UserRoleTypes } from '#/user/user/domain';
import { AgentPermissionService } from './domain/agentPermission.service';
import { AgentToolStateService } from './domain/agentToolState.service';
import { toReaderView } from './domain/agentReaderView';
import type { IAgentData } from './domain/agent.types';
import {
  UserAgentService,
  type IAgentCreator,
} from './domain/userAgent.service';
import {
  UserAgentError,
  UserAgentErrorCodes,
  type IAgentOffer,
} from './domain/userAgent.types';
import { AgentDto, AgentOfferDto, CreateMyAgentDto } from './dtos';

/** The person behind a request; a non-person bearer is refused. */
function creatorOf(req: Request): IAgentCreator {
  const caller = accessCallerOf(req);
  if (caller.kind !== 'person') {
    throw new ForbiddenException(
      'Only a signed-in person has agents of their own.',
    );
  }
  return { userId: caller.userId, role: caller.role };
}

/** Each refusal as contracts/api.md states it. */
export function userAgentErrorToHttp(err: unknown): never {
  if (!(err instanceof UserAgentError)) throw err;
  switch (err.code) {
    case UserAgentErrorCodes.TemplateNotFound:
      // Not offered, not visible and not existing answer alike (FR-004).
      throw new NotFoundException(err.message);
    case UserAgentErrorCodes.NameInvalid:
      throw new BadRequestException(err.message);
    default:
      throw new ConflictException({ code: err.code, message: err.message });
  }
}

/**
 * A person's own agents (RANCH-64, specs/049): the offer and the create.
 * Any signed-in person; a User within their quota and from the templates
 * offered to them, an Owner or Admin from the templates they see.
 */
@ApiTags('agents')
@ApiBearerAuth()
@Controller('me')
export class MeAgentController {
  constructor(
    private readonly userAgents: UserAgentService,
    private readonly users: IUserGateway,
    private readonly permission: AgentPermissionService,
    private readonly toolState: AgentToolStateService,
  ) {}

  @Get('agent-offer')
  @Roles(UserRoleTypes.User)
  @ApiOperation({
    operationId: 'getMyAgentOffer',
    summary:
      'Whether the caller can create an agent of their own, and from which templates (RANCH-64). A User gets the templates offered to them (RANCH-62) and their quota; an Owner or Admin gets the templates they see and `quota: null`. `reason` says why the form is closed: quota_zero, quota_reached or no_templates. Each template is the card people choose from: its texts, size, counts and picture. The Ranch assistant’s own template is in nobody’s offer.',
  })
  @ApiOkResponse({ type: AgentOfferDto })
  offer(@Req() req: Request): Promise<IAgentOffer> {
    return this.userAgents.offer(creatorOf(req));
  }

  @Post('agents')
  @Roles(UserRoleTypes.User)
  @ApiOperation({
    operationId: 'createMyAgent',
    summary:
      'Create an agent of the caller’s own from a template and a name (RANCH-64). Everything else comes from the template; the agent is private and the caller is its creator. 404 for a template not offered to the caller (or not visible to an operator) and for the Ranch assistant’s own, 409 QUOTA_REACHED, NAME_TAKEN (one of the caller’s agents has this name, case-insensitive) or NO_ROOM (the cluster has no free slot), 400 for an empty name or one longer than 64. Owner and Admin are not counted.',
  })
  @ApiCreatedResponse({ type: AgentDto })
  @ApiNotFoundResponse({ description: 'Template not found' })
  @ApiConflictResponse({ description: 'QUOTA_REACHED, NAME_TAKEN or NO_ROOM' })
  @ApiBadRequestResponse({ description: 'Name empty or longer than 64' })
  async create(
    @Body() dto: CreateMyAgentDto,
    @Req() req: Request,
  ): Promise<AgentDto | null> {
    const caller = creatorOf(req);
    let agent: IAgentData | null;
    try {
      agent = await this.userAgents.create(caller, {
        templateId: dto.templateId,
        name: dto.name,
      });
    } catch (err) {
      return userAgentErrorToHttp(err);
    }
    return agent ? this.asCreatorSeesIt(agent, caller) : null;
  }

  /**
   * The agent as `GET /agents/:id` returns it to its creator
   * (`AgentController.present`): whole for one who may manage it, the
   * creator named only to an Owner or Admin, no pin yet.
   */
  private async asCreatorSeesIt(
    agent: IAgentData,
    caller: IAgentCreator,
  ): Promise<AgentDto> {
    const party = {
      kind: 'person' as const,
      userId: caller.userId,
      role: caller.role,
    };
    const shown = (await this.permission.canManage(party, agent))
      ? agent
      : toReaderView(agent);
    const operator =
      caller.role === UserRoleTypes.Owner ||
      caller.role === UserRoleTypes.Admin;
    const me = operator
      ? await this.users.findById(caller.userId).catch(() => null)
      : null;
    const { createdById: _createdById, ...rest } = shown;
    return {
      ...rest,
      pinned: false,
      toolState: this.toolState.summary(agent.id),
      createdByMe: true,
      createdBy: operator
        ? {
            id: caller.userId,
            name: me?.name ?? null,
            email: me?.email ?? null,
          }
        : null,
    } as AgentDto;
  }
}
