import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Put,
  Req,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { Roles } from '#/user/auth/guards';
import { UserRoleTypes } from '#/user/user/domain';
import { templateEditorOf } from '#/user/templateAccess/templateAccess.controller';
import {
  AgentQuotaError,
  AgentQuotaErrorCodes,
  AgentQuotaService,
} from './domain';
import { AgentQuotaDto, RoleOfferDto, SetAgentQuotaDto } from './dtos';

function toHttp(err: unknown): never {
  if (!(err instanceof AgentQuotaError)) throw err;
  const body = { code: err.code, message: err.message };
  switch (err.code) {
    case AgentQuotaErrorCodes.NotEditable:
      throw new ForbiddenException(body);
    case AgentQuotaErrorCodes.Invalid:
      throw new BadRequestException(body);
    case AgentQuotaErrorCodes.Changed:
      throw new ConflictException(body);
    default:
      throw new NotFoundException(err.message);
  }
}

/**
 * How many agents a User may own (RANCH-62, specs/048). Per account: the
 * Owner for any User, an Admin for Users. The User role's number and who
 * differs from the role: the Owner only, outside `/users` so it is never
 * read as a user id.
 */
@ApiTags('users')
@ApiBearerAuth()
@Controller()
export class AgentQuotaController {
  constructor(private readonly quotas: AgentQuotaService) {}

  @Get('users/:id/agent-quota')
  @Roles(UserRoleTypes.Admin)
  @ApiOperation({
    operationId: 'getUserAgentQuota',
    summary: "One user's agent quota and how many agents they own.",
  })
  @ApiOkResponse({ type: AgentQuotaDto })
  @ApiForbiddenResponse({
    description:
      '`ACCESS_NOT_EDITABLE`: not a User account, the caller, or the Owner.',
  })
  async get(
    @Param('id') id: string,
    @Req() req: Request,
  ): Promise<AgentQuotaDto> {
    try {
      return await this.quotas.view(templateEditorOf(req), id);
    } catch (err) {
      return toHttp(err);
    }
  }

  @Put('users/:id/agent-quota')
  @Roles(UserRoleTypes.Admin)
  @ApiOperation({
    operationId: 'setUserAgentQuota',
    summary:
      "Set one user's own agent quota. Lower than what they own is saved; `over` says by how much, and nothing is stopped.",
  })
  @ApiOkResponse({ type: AgentQuotaDto })
  @ApiConflictResponse({
    description: '`ACCESS_CHANGED`: `version` is not current.',
  })
  async set(
    @Param('id') id: string,
    @Body() dto: SetAgentQuotaDto,
    @Req() req: Request,
  ): Promise<AgentQuotaDto> {
    try {
      return await this.quotas.setForUser(
        templateEditorOf(req),
        id,
        dto.quota,
        dto.version,
      );
    } catch (err) {
      return toHttp(err);
    }
  }

  @Delete('users/:id/agent-quota')
  @Roles(UserRoleTypes.Admin)
  @ApiOperation({
    operationId: 'resetUserAgentQuota',
    summary: "Return one user to the User role's agent quota.",
  })
  @ApiOkResponse({ type: AgentQuotaDto })
  async reset(
    @Param('id') id: string,
    @Req() req: Request,
  ): Promise<AgentQuotaDto> {
    try {
      return await this.quotas.resetForUser(templateEditorOf(req), id);
    } catch (err) {
      return toHttp(err);
    }
  }

  @Get('role-offer')
  @Roles(UserRoleTypes.Owner)
  @ApiOperation({
    operationId: 'getRoleOffer',
    summary:
      'What the User role gets: its agent quota, how many templates have the Users audience, and every user whose quota or templates differ. Owner only.',
  })
  @ApiOkResponse({ type: RoleOfferDto })
  roleOffer(): Promise<RoleOfferDto> {
    return this.quotas.roleOffer();
  }

  @Put('role-offer/quota')
  @Roles(UserRoleTypes.Owner)
  @ApiOperation({
    operationId: 'setRoleAgentQuota',
    summary:
      'How many agents every user without their own number may own. Owner only.',
  })
  @ApiOkResponse({ type: RoleOfferDto })
  @ApiConflictResponse({
    description: '`ACCESS_CHANGED`: `version` is not current.',
  })
  async setRoleQuota(
    @Body() dto: SetAgentQuotaDto,
    @Req() req: Request,
  ): Promise<RoleOfferDto> {
    try {
      return await this.quotas.setRoleQuota(
        templateEditorOf(req),
        dto.quota,
        dto.version,
      );
    } catch (err) {
      return toHttp(err);
    }
  }
}
