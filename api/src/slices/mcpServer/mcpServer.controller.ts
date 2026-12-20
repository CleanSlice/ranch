import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Patch,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { ChangesAssistantIngredient } from '#/agent/assistantBuild/guards';
import { AssistantBuildService } from '#/agent/assistantBuild/domain/assistantBuild.service';
import { IMcpServerGateway, McpServerService, mcpServerAsRead } from './domain';
import { keepUnlessGiven } from '#/setup/writeOnly';
import { CreateMcpServerDto, McpServerDto, UpdateMcpServerDto } from './dtos';
import { McpToolSummaryDto } from './dtos/mcpToolSummary.dto';
import { McpRegistryService } from '#/mcp/services/mcp-registry.service';
import { JwtAuthGuard, Roles, RolesGuard } from '#/user/auth/guards';
import { UserRoleTypes } from '#/user/user/domain';

@ApiTags('mcp-servers')
@ApiBearerAuth()
@Controller('mcp-servers')
@UseGuards(JwtAuthGuard, RolesGuard)
export class McpServerController {
  constructor(
    private gateway: IMcpServerGateway,
    private registry: McpRegistryService,
    private build: AssistantBuildService,
    private servers: McpServerService,
  ) {}

  @Get()
  @Roles(UserRoleTypes.Owner, UserRoleTypes.Admin)
  @ApiOperation({ summary: 'List all MCP servers registered in this Ranch.' })
  @ApiOkResponse({ type: [McpServerDto] })
  async findAll() {
    // A credential is write-only, for everybody (CLEAN-275).
    return this.build.mark(
      'mcpServer',
      (await this.gateway.findAll()).map(mcpServerAsRead),
    );
  }

  // Before `:id`, or Express reads "tools" as an id.
  @Get('tools')
  @Roles(UserRoleTypes.Owner, UserRoleTypes.Admin)
  @ApiOperation({
    summary:
      'The tools the built-in Documents MCP server offers — name, topic, title, description — for a template tool allowlist (CLEAN-209). The static catalogue: per-caller gating is not applied here.',
  })
  @ApiOkResponse({ type: [McpToolSummaryDto] })
  listTools(): McpToolSummaryDto[] {
    return this.registry
      .getTools()
      .map((t) => ({
        name: t.metadata.name,
        topic: t.metadata.topic ?? null,
        title: t.metadata.title ?? null,
        description: t.metadata.description ?? '',
      }))
      .sort(
        (a, b) =>
          (a.topic ?? '').localeCompare(b.topic ?? '') ||
          a.name.localeCompare(b.name),
      );
  }

  @Get(':id')
  @Roles(UserRoleTypes.Owner, UserRoleTypes.Admin)
  @ApiOperation({ summary: 'Get an MCP server by id.' })
  @ApiOkResponse({ type: McpServerDto })
  async findById(@Param('id') id: string) {
    const server = await this.gateway.findById(id);
    if (!server) throw new NotFoundException('MCP server not found');
    return this.build.markOne('mcpServer', mcpServerAsRead(server));
  }

  @Post()
  @Roles(UserRoleTypes.Owner, UserRoleTypes.Admin)
  @ApiOperation({ summary: 'Register a new MCP server.' })
  @ApiOkResponse({ type: McpServerDto })
  async create(@Body() dto: CreateMcpServerDto) {
    const created = await this.servers.create(
      keepUnlessGiven(dto, ['authValue']),
    );
    return this.build.markOne('mcpServer', mcpServerAsRead(created));
  }

  @Patch(':id')
  @Roles(UserRoleTypes.Owner, UserRoleTypes.Admin)
  @ChangesAssistantIngredient('mcpServer', 'id')
  @ApiOperation({
    summary:
      'Update an MCP server. authValue: omitted or empty keeps the stored credential, null clears it, a value replaces it; the answer says only authValueSet (CLEAN-275). A server the Ranch assistant is handed (attached to its template, or one of the built-ins every agent gets) receives its calls, and the Ranch server its token: 403 ASSISTANT_BUILT_FROM for anybody but the Owner, here and on DELETE (CLEAN-271).',
  })
  @ApiOkResponse({ type: McpServerDto })
  async update(@Param('id') id: string, @Body() dto: UpdateMcpServerDto) {
    const existing = await this.gateway.findById(id);
    if (!existing) throw new NotFoundException('MCP server not found');
    if (existing.builtIn) {
      // Built-ins (Ranch's own MCP) can be enabled/disabled but not edited —
      // their url and auth model is owned by the api itself.
      const allowed: UpdateMcpServerDto = {
        enabled: dto.enabled,
        description: dto.description,
      };
      return this.build.markOne(
        'mcpServer',
        mcpServerAsRead(await this.servers.update(existing, allowed)),
      );
    }
    return this.build.markOne(
      'mcpServer',
      mcpServerAsRead(
        await this.servers.update(
          existing,
          keepUnlessGiven(dto, ['authValue']),
        ),
      ),
    );
  }

  @Delete(':id')
  @Roles(UserRoleTypes.Owner, UserRoleTypes.Admin)
  @ChangesAssistantIngredient('mcpServer', 'id')
  @ApiOperation({
    summary:
      'Delete an MCP server. Built-in entries (e.g. the Ranch MCP itself) cannot be deleted — only disabled.',
  })
  async remove(@Param('id') id: string) {
    const existing = await this.gateway.findById(id);
    if (!existing) throw new NotFoundException('MCP server not found');
    if (existing.builtIn) {
      throw new ForbiddenException(
        'Built-in MCP servers cannot be deleted — disable them via PATCH /mcp-servers/:id { enabled: false } instead.',
      );
    }
    return this.gateway.delete(id);
  }
}
