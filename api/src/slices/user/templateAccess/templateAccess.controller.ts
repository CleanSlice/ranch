import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Put,
  Req,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { Roles } from '#/user/auth/guards';
import { UserRoleTypes } from '#/user/user/domain';
import { accessCallerOf } from '#/user/agentAccess/guards/agentAccess.guard';
import type { IAccessEditor } from '#/user/agentAccess/domain/agentAccess.types';
import {
  TemplateAccessError,
  TemplateAccessErrorCodes,
  TemplateAccessService,
} from './domain';
import { SetTemplateAccessDto, TemplateAccessDto } from './dtos';

/** The person behind a console request, as the editing rules read them. */
export function templateEditorOf(req: Request | undefined): IAccessEditor {
  const caller = accessCallerOf(req);
  return caller.kind === 'person'
    ? { kind: 'person', userId: caller.userId, role: caller.role }
    : { kind: 'person', userId: '', role: UserRoleTypes.Agent };
}

export function templateAccessErrorToHttp(err: unknown): never {
  if (!(err instanceof TemplateAccessError)) throw err;
  const body = { code: err.code, message: err.message };
  switch (err.code) {
    case TemplateAccessErrorCodes.NotEditable:
      throw new ForbiddenException(body);
    case TemplateAccessErrorCodes.ListsOverlap:
      throw new BadRequestException(body);
    case TemplateAccessErrorCodes.HasAgents:
      throw new ConflictException({ ...body, agents: err.agents ?? [] });
    case TemplateAccessErrorCodes.Changed:
      throw new ConflictException(body);
    default:
      // The ordinary "not found": a template out of view is not told apart.
      throw new NotFoundException(err.message);
  }
}

/**
 * Which templates one User gets (RANCH-62, specs/048): the User role's,
 * adjusted for this account. Owner: any User. Admin: Users, with templates
 * they can see.
 */
@ApiTags('users')
@ApiBearerAuth()
@Controller('users/:id/template-access')
@Roles(UserRoleTypes.Admin)
export class TemplateAccessController {
  constructor(private readonly access: TemplateAccessService) {}

  @Get()
  @ApiOperation({
    operationId: 'getUserTemplateAccess',
    summary:
      "One user's templates as the caller may see them: what the user gets, the templates added for them and those taken away, each saying whether it still changes anything.",
  })
  @ApiOkResponse({ type: TemplateAccessDto })
  @ApiForbiddenResponse({
    description:
      '`ACCESS_NOT_EDITABLE`: not a User account, the caller, or the Owner.',
  })
  @ApiNotFoundResponse({ description: 'No user with this id.' })
  async get(
    @Param('id') id: string,
    @Req() req: Request,
  ): Promise<TemplateAccessDto> {
    try {
      return await this.access.view(templateEditorOf(req), id);
    } catch (err) {
      return templateAccessErrorToHttp(err);
    }
  }

  @Put()
  @ApiOperation({
    operationId: 'setUserTemplateAccess',
    summary:
      "Replace the part of one user's template exceptions inside the caller's view; entries about templates the caller cannot see are kept. Taking away a template the user owns agents built from answers 409 TEMPLATE_REMOVAL_HAS_AGENTS and saves nothing until `agents` says keep or deny.",
  })
  @ApiOkResponse({ type: TemplateAccessDto })
  @ApiBadRequestResponse({ description: '`ACCESS_LISTS_OVERLAP`.' })
  @ApiForbiddenResponse({ description: '`ACCESS_NOT_EDITABLE`.' })
  @ApiNotFoundResponse({
    description: 'No such user, or `Template not found`.',
  })
  @ApiConflictResponse({
    description:
      '`TEMPLATE_REMOVAL_HAS_AGENTS` with `agents: [{ id, name, templateId }]`, or `ACCESS_CHANGED`.',
  })
  async set(
    @Param('id') id: string,
    @Body() dto: SetTemplateAccessDto,
    @Req() req: Request,
  ): Promise<TemplateAccessDto> {
    try {
      return await this.access.replace(templateEditorOf(req), id, {
        added: dto.added,
        removed: dto.removed,
        version: dto.version,
        agents: dto.agents,
      });
    } catch (err) {
      return templateAccessErrorToHttp(err);
    }
  }
}
