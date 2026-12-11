import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Put,
  Req,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import type { IAuthTokenPayload } from '#/user/auth/domain';
import { Roles } from '#/user/auth/guards';
import { UserRoleTypes } from '#/user/user/domain';
import { ManagesAgent } from '#/agent/agent/guards';
import { refuseAgentWrite } from './domain/agentTokenGuard';
import { WorkspaceFiles } from './domain';
import {
  IDENTITY_FILES,
  adminBlocksOf,
  isIdentityFile,
  personView,
  withPersonEdit,
} from './domain/identityFiles';
import { IdentityFileDto, SaveIdentityFileDto } from './dtos';

type AuthedRequest = Request & { user?: IAuthTokenPayload };

/**
 * An agent's identity files for whoever may manage it (RANCH-71): its
 * character (SOUL.md), what it knows about the person (USER.md) and its
 * routine (HEARTBEAT.md), and nothing else of its workspace. The user
 * console's Personality editor reads and saves them here; operators keep the
 * whole workspace through the files routes.
 *
 * A User reaches these for an agent they created: the role lets them as far
 * as `@ManagesAgent`, and its `canManage` admits, among Users, only the
 * creator. What an administrator wrote for administrators only is neither
 * shown nor lost (`personView`, `withPersonEdit`).
 */
@ApiTags('files')
@Controller('agents/:agentId/identity')
@ManagesAgent('agentId')
@Roles(UserRoleTypes.Owner, UserRoleTypes.Admin, UserRoleTypes.User)
export class IdentityController {
  constructor(private readonly files: WorkspaceFiles) {}

  @Get()
  @ApiOperation({
    summary:
      'An agent’s SOUL.md, USER.md and HEARTBEAT.md as the person may see them: without their administrators’ blocks. Owner, Admin, or a User who created the agent.',
  })
  @ApiOkResponse({ type: [IdentityFileDto] })
  async list(@Param('agentId') agentId: string): Promise<IdentityFileDto[]> {
    const limits = await this.files.curatedLimits(agentId);
    return Promise.all(
      IDENTITY_FILES.map((name) => this.view(agentId, name, limits[name])),
    );
  }

  @Put(':name')
  @ApiOperation({
    summary:
      'Save one of SOUL.md, USER.md, HEARTBEAT.md from the person’s text. Its administrators’ blocks are kept, first; a text with an admin-only marker is refused (400). Applied on the agent’s next start. 412 when the file changed after `ifUnmodifiedSince`; 400 over the file’s limit.',
  })
  @ApiOkResponse({ type: IdentityFileDto })
  async save(
    @Param('agentId') agentId: string,
    @Param('name') name: string,
    @Body() dto: SaveIdentityFileDto,
    @Req() req: AuthedRequest,
  ): Promise<IdentityFileDto> {
    refuseAgentWrite(req);
    if (!isIdentityFile(name)) throw new NotFoundException('File not found');
    const stored = await this.storedText(agentId, name);
    const next = withPersonEdit(stored ?? '', dto.content);
    if (next === null) {
      throw new BadRequestException(
        'The text may not contain admin-only markers.',
      );
    }
    await this.files.save(agentId, name, next, {
      ifUnmodifiedSince: dto.ifUnmodifiedSince
        ? new Date(dto.ifUnmodifiedSince)
        : undefined,
    });
    const limits = await this.files.curatedLimits(agentId);
    return this.view(agentId, name, limits[name]);
  }

  private async storedText(
    agentId: string,
    name: string,
  ): Promise<string | null> {
    try {
      return (await this.files.read(agentId, name)).content;
    } catch (err) {
      if (err instanceof NotFoundException) return null;
      throw err;
    }
  }

  private async view(
    agentId: string,
    name: string,
    limit: number | undefined,
  ): Promise<IdentityFileDto> {
    let stored: { content: string; updatedAt: Date } | null = null;
    try {
      stored = await this.files.read(agentId, name);
    } catch (err) {
      if (!(err instanceof NotFoundException)) throw err;
    }
    const blocks = stored ? adminBlocksOf(stored.content) : [];
    return {
      name,
      content: stored ? personView(stored.content) : '',
      updatedAt: stored ? stored.updatedAt.toISOString() : null,
      limit: limit ?? null,
      reserved: blocks.reduce((sum, b) => sum + b.length, 0),
    };
  }
}
