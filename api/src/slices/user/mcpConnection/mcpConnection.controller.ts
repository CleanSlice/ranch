import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Req,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Request } from 'express';
import { IInfraConfigGateway } from '#/setting/domain/infraConfig.gateway';
import { IAuthTokenPayload } from '../auth/domain/auth.types';
import { Roles } from '../auth/guards';
import { UserRoleTypes } from '../user/domain';
import { McpConnectionService } from './domain/mcpConnection.service';
import { McpConnectionError } from './domain/mcpConnection.types';
import {
  CreateMcpConnectionDto,
  CreatedMcpConnectionDto,
  McpConnectionDto,
  MyMcpConnectionsDto,
} from './dtos/mcpConnection.dto';

type Authed = Request & { user: IAuthTokenPayload };

/** The tool server's own path under the API's address (`McpModule.forRoot`). */
const TOOL_SERVER_PATH = '/mcp/mcp';

/**
 * A person's own MCP clients (RANCH-121). The `me/` routes are the caller's
 * own connections, for any signed-in account; the two without it are the
 * Owner's view of everybody's.
 *
 * None of these routes accepts a client key: a key opens the tool server
 * only, so it cannot be used to make another key.
 */
@ApiTags('mcp-connections')
@ApiBearerAuth()
@Controller()
export class McpConnectionController {
  constructor(
    private service: McpConnectionService,
    private infra: IInfraConfigGateway,
  ) {}

  @Get('me/mcp-connections')
  @Roles(UserRoleTypes.User)
  @ApiOperation({
    summary:
      'The caller’s own client connections, expired ones included, and the address of the tool server to connect to. Never a key.',
  })
  async mine(@Req() req: Authed): Promise<MyMcpConnectionsDto> {
    const base = (await this.infra.getApiPublicUrl()).replace(/\/+$/, '');
    return {
      serverUrl: `${base}${TOOL_SERVER_PATH}`,
      connections: await this.service.listOwn(req.user.sub),
    };
  }

  @Post('me/mcp-connections')
  @Roles(UserRoleTypes.User)
  @ApiOperation({
    summary:
      'Create a connection for one MCP client. The key is returned in this answer and in no other; only its hash is stored. It opens the tool server only, acts as the caller’s account as it is at each request, and ends after `days` (30, 90 or 365; 90 when left out).',
  })
  async create(
    @Req() req: Authed,
    @Body() dto: CreateMcpConnectionDto,
  ): Promise<CreatedMcpConnectionDto> {
    try {
      return await this.service.create(
        req.user.sub,
        dto,
        new Date(),
        req.user.sid,
      );
    } catch (e) {
      if (!(e instanceof McpConnectionError)) throw e;
      throw new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        code: e.code,
        message: e.message,
      });
    }
  }

  @Delete('me/mcp-connections/:id')
  @Roles(UserRoleTypes.User)
  @HttpCode(204)
  @ApiOperation({
    summary:
      'Revoke one of the caller’s own connections: the client’s next request is refused. A connection of another account answers 404, as one that does not exist.',
  })
  async removeMine(@Req() req: Authed, @Param('id') id: string): Promise<void> {
    const found = await this.service.findOwn(req.user.sub, id);
    if (!found) throw new NotFoundException('Connection not found');
    await this.service.remove(id);
  }

  @Get('mcp-connections')
  @Roles(UserRoleTypes.Owner)
  @ApiOperation({
    summary: 'Every account’s client connections. Never a key.',
  })
  all(): Promise<McpConnectionDto[]> {
    return this.service.listAll();
  }

  @Delete('mcp-connections/:id')
  @Roles(UserRoleTypes.Owner)
  @HttpCode(204)
  @ApiOperation({ summary: 'Revoke any account’s connection.' })
  async remove(@Param('id') id: string): Promise<void> {
    const found = await this.service.findAny(id);
    if (!found) throw new NotFoundException('Connection not found');
    await this.service.remove(id);
  }
}
