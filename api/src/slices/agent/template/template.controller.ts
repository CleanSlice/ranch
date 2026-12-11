import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Req,
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiOkResponse,
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { ChangesAssistantIngredient } from '#/agent/assistantBuild/guards';
import { AssistantBuildService } from '#/agent/assistantBuild/domain/assistantBuild.service';
import { accessCallerOf } from '#/user/agentAccess/guards/agentAccess.guard';
import { ILlmGateway } from '#/llm/domain/llm.gateway';
import {
  ITemplateGateway,
  ITemplateData,
  TemplateVisibilityService,
  templateModelRefusal,
} from './domain';
import {
  TemplateAudienceError,
  TemplateAudienceErrorCodes,
  TemplateAudienceService,
} from './domain/templateAudience.service';
import { TemplateScoped } from './guards';
import {
  CreateTemplateDto,
  TemplateDto,
  SetTemplateAudienceDto,
  SetTemplateMcpsDto,
  SetTemplateSkillsDto,
  SetTemplateToolsDto,
  UpdateTemplateDto,
} from './dtos';

/**
 * The person creating a template, for `Template.createdById` (RANCH-61):
 * a person's own token. Never an agent runtime: it has no account.
 */
export function creatorOf(req: Request | undefined): string | null {
  const caller = accessCallerOf(req);
  return caller.kind === 'person' ? caller.userId : null;
}

/**
 * Templates (RANCH-61): every route that names one carries
 * `@TemplateScoped`, so a template outside the caller's view answers 404 and
 * one they see but did not create answers 403 TEMPLATE_NOT_YOURS before the
 * handler runs. The handlers below therefore find what they name.
 */
@ApiTags('templates')
@Controller('templates')
export class TemplateController {
  constructor(
    private templateGateway: ITemplateGateway,
    private build: AssistantBuildService,
    private visibility: TemplateVisibilityService,
    private audience: TemplateAudienceService,
    private llms: ILlmGateway,
  ) {}

  @Get()
  @ApiOperation({
    summary:
      'List the templates the caller can see (RANCH-61): the Owner every one, an Administrator their own and every template that is not private.',
  })
  @ApiOkResponse({ type: [TemplateDto] })
  async findAll(@Req() req?: Request) {
    const caller = accessCallerOf(req);
    return this.visibility.present(
      caller,
      await this.build.mark('template', await this.visibility.listFor(caller)),
    );
  }

  @Get(':id')
  @TemplateScoped({ source: 'id', need: 'see' })
  @ApiOperation({ summary: 'Get template by ID' })
  @ApiOkResponse({ type: TemplateDto })
  async findById(@Param('id') id: string, @Req() req?: Request) {
    return this.show(req, await this.require(id));
  }

  @Post()
  @ApiOperation({
    summary:
      'Create a new agent template. The caller is its creator; `audience` defaults to private (RANCH-61).',
  })
  @ApiOkResponse({ type: TemplateDto })
  @ApiBadRequestResponse({
    description:
      '`llmCredentialId` names no credential, or one that cannot chat.',
  })
  async create(@Body() dto: CreateTemplateDto, @Req() req?: Request) {
    await this.checkModel(dto.llmCredentialId);
    const template = await this.templateGateway.create({
      ...dto,
      createdById: creatorOf(req),
      audience: dto.audience ?? 'private',
    });
    return this.show(req, template);
  }

  @Put(':id')
  @TemplateScoped({ source: 'id', need: 'manage' })
  @ChangesAssistantIngredient('template', 'id')
  @ApiOperation({
    summary:
      'Update a template. Its creator or the Owner only (RANCH-61). A template the Ranch assistant is built from is the Owner’s to change: 403 ASSISTANT_BUILT_FROM for anybody else (CLEAN-271); so are its skills, MCP servers, tools, files and its deletion.',
  })
  @ApiOkResponse({ type: TemplateDto })
  @ApiBadRequestResponse({
    description:
      '`llmCredentialId` names no credential, or one that cannot chat.',
  })
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateTemplateDto,
    @Req() req?: Request,
  ) {
    await this.checkModel(dto.llmCredentialId);
    return this.show(req, await this.templateGateway.update(id, dto));
  }

  @Put(':id/audience')
  @TemplateScoped({ source: 'id', need: 'manage' })
  @ChangesAssistantIngredient('template', 'id')
  @ApiOperation({
    summary:
      'Change who sees a template (RANCH-61). Its creator or the Owner only. Lowering it from users while Users own agents built from it answers 409 TEMPLATE_AUDIENCE_HAS_USER_AGENTS with those agents and saves nothing; send again with agents: keep or deny.',
  })
  @ApiOkResponse({ type: TemplateDto })
  @ApiConflictResponse({
    description:
      '`TEMPLATE_AUDIENCE_HAS_USER_AGENTS` with `agents: [{ id, name, ownerId, ownerName }]`, or `TEMPLATE_CHANGED` when `version` is stale.',
  })
  @ApiForbiddenResponse({
    description: '`TEMPLATE_NOT_YOURS` or `ASSISTANT_BUILT_FROM`.',
  })
  @ApiNotFoundResponse({ description: 'Template not found.' })
  async setAudience(
    @Param('id') id: string,
    @Body() dto: SetTemplateAudienceDto,
    @Req() req?: Request,
  ) {
    const caller = accessCallerOf(req);
    try {
      const saved = await this.audience.change(caller, await this.require(id), {
        audience: dto.audience,
        agents: dto.agents,
        version: dto.version,
      });
      return this.show(req, saved);
    } catch (e) {
      if (e instanceof TemplateAudienceError) {
        throw new ConflictException({
          code: e.code,
          message: e.message,
          ...(e.code === TemplateAudienceErrorCodes.HasUserAgents && {
            agents: e.agents,
          }),
        });
      }
      throw e;
    }
  }

  @Put(':id/skills')
  @TemplateScoped({ source: 'id', need: 'manage' })
  @ChangesAssistantIngredient('template', 'id')
  @ApiOperation({
    summary:
      'Replace the skill set attached to a template. Body lists the full desired set; omitted IDs are detached.',
  })
  async setSkills(
    @Param('id') id: string,
    @Body() dto: SetTemplateSkillsDto,
    @Req() req?: Request,
  ) {
    return this.show(
      req,
      await this.templateGateway.setSkills(id, dto.skillIds),
    );
  }

  @Put(':id/mcps')
  @TemplateScoped({ source: 'id', need: 'manage' })
  @ChangesAssistantIngredient('template', 'id')
  @ApiOperation({
    summary:
      'Replace the MCP servers attached to a template. Body lists the full desired set; omitted IDs are detached. Agents created from this template inherit these MCPs at deploy time.',
  })
  async setMcps(
    @Param('id') id: string,
    @Body() dto: SetTemplateMcpsDto,
    @Req() req?: Request,
  ) {
    return this.show(
      req,
      await this.templateGateway.setMcps(id, dto.mcpServerIds),
    );
  }

  @Put(':id/tools')
  @TemplateScoped({ source: 'id', need: 'manage' })
  @ChangesAssistantIngredient('template', 'id')
  @ApiOperation({
    summary:
      'Limit the Documents MCP tools agents of this template may list and call (CLEAN-209). `toolNames: null` restores every tool (the default). A pod reads the list when it connects, so running agents see it after a restart.',
  })
  async setTools(
    @Param('id') id: string,
    @Body() dto: SetTemplateToolsDto,
    @Req() req?: Request,
  ) {
    return this.show(
      req,
      await this.templateGateway.setToolAllowlist(id, dto.toolNames),
    );
  }

  @Delete(':id')
  @TemplateScoped({ source: 'id', need: 'manage' })
  @ChangesAssistantIngredient('template', 'id')
  @ApiOperation({ summary: 'Delete a template' })
  async remove(@Param('id') id: string) {
    const agentCount = await this.templateGateway.countAgents(id);
    if (agentCount > 0) {
      throw new ConflictException(
        `Cannot delete template — ${agentCount} agent${agentCount === 1 ? '' : 's'} still using it.`,
      );
    }
    await this.templateGateway.delete(id);
    return { id };
  }

  /** 400 for a model a template cannot carry (RANCH-64). */
  private async checkModel(id: string | null | undefined): Promise<void> {
    const refusal = await templateModelRefusal(this.llms, id);
    if (refusal) throw new BadRequestException(refusal);
  }

  /** The guard has proved it exists and is visible; a race may still remove it. */
  private async require(id: string): Promise<ITemplateData> {
    const template = await this.templateGateway.findById(id);
    if (!template) throw new NotFoundException('Template not found');
    return template;
  }

  private async show(req: Request | undefined, template: ITemplateData) {
    return this.visibility.presentOne(
      accessCallerOf(req),
      await this.build.markOne('template', template),
    );
  }
}
