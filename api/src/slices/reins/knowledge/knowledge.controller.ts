import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  Req,
  HttpCode,
  ServiceUnavailableException,
} from '@nestjs/common';
import {
  ApiTags,
  ApiOperation,
  ApiOkResponse,
  ApiQuery,
} from '@nestjs/swagger';
import type { Request } from 'express';
import { IAuthTokenPayload } from '#/user/auth/domain/auth.types';
import { ChangesAssistantIngredient } from '#/agent/assistantBuild/guards';
import { AssistantBuildService } from '#/agent/assistantBuild/domain/assistantBuild.service';
import { KnowledgeService } from './domain/knowledge.service';
import { IKnowledgeConfigGateway } from '../config/domain/knowledgeConfig.gateway';
import { IGraphData } from './domain/knowledge.types';
import { ILightragClient } from '../lightrag/domain/lightrag.client';
import { ILightragRuntimeConfig } from '../lightrag/domain/lightrag.types';
import { ILlmGateway } from '#/llm/domain';
import {
  CreateKnowledgeDto,
  UpdateKnowledgeDto,
  FilterKnowledgeDto,
  KnowledgePageDto,
  QueryKnowledgeDto,
  GetGraphDto,
  GetGraphLabelsDto,
  GraphDto,
  GraphLabelsDto,
  KnowledgeQueryResultDto,
  KnowledgeOverviewDto,
} from './dtos';

@ApiTags('knowledges')
@Controller('knowledges')
export class KnowledgeController {
  constructor(
    private readonly service: KnowledgeService,
    private readonly knowledgeConfig: IKnowledgeConfigGateway,
    private readonly lightrag: ILightragClient,
    private readonly llm: ILlmGateway,
    private readonly build: AssistantBuildService,
  ) {}

  private async requireEnabled(): Promise<void> {
    if (!(await this.knowledgeConfig.isEnabled())) {
      throw new ServiceUnavailableException(
        'Knowledge service is not configured',
      );
    }
  }

  @Get()
  @ApiOperation({
    summary: 'List knowledges (searchable, paged)',
    operationId: 'getKnowledges',
  })
  @ApiOkResponse({ type: KnowledgePageDto })
  async list(@Query() dto: FilterKnowledgeDto): Promise<KnowledgePageDto> {
    if (!(await this.knowledgeConfig.isEnabled())) {
      return { items: [], total: 0, page: 1, perPage: dto.perPage ?? 50 };
    }
    const page = await this.service.listPage({
      search: dto.search,
      page: dto.page,
      perPage: dto.perPage,
    });
    return {
      ...page,
      items: await this.build.mark('knowledge', page.items),
    };
  }

  @Get('status')
  @ApiOperation({
    summary: 'Knowledge service availability and setup readiness',
    operationId: 'getKnowledgeStatus',
  })
  async status(): Promise<{
    enabled: boolean;
    setup: {
      hasChatCredential: boolean;
      hasEmbeddingCredential: boolean;
      hasUrl: boolean;
      hasBucket: boolean;
      hasCredentialsSelected: boolean;
      isHealthy: boolean;
    };
    runtime: ILightragRuntimeConfig | null;
  }> {
    const [config, selected, hasChat, hasEmbedding] = await Promise.all([
      this.knowledgeConfig.resolve(),
      this.knowledgeConfig.getSelectedCredentialIds(),
      this.llm.hasCredentialWithCapability('chat'),
      this.llm.hasCredentialWithCapability('embedding'),
    ]);

    let isHealthy = false;
    let runtime: ILightragRuntimeConfig | null = null;
    if (config.url.length > 0) {
      try {
        const health = await this.lightrag.health();
        isHealthy = health.ok;
        runtime = health.configuration;
      } catch {
        isHealthy = false;
      }
    }

    return {
      enabled: config.enabled,
      setup: {
        hasChatCredential: hasChat,
        hasEmbeddingCredential: hasEmbedding,
        hasUrl: config.url.length > 0,
        hasBucket: config.bucket.length > 0,
        // Only the chat credential is an admin-side choice. The embedding
        // model is whatever the LightRAG container was started with, so it is
        // reported through `runtime` instead of being picked here.
        hasCredentialsSelected: selected.chat !== null,
        isHealthy,
      },
      runtime,
    };
  }

  @Get(':id/graph/labels')
  @ApiOperation({
    summary: 'List entity labels of one knowledge base',
    operationId: 'getGraphLabels',
  })
  @ApiOkResponse({ type: GraphLabelsDto })
  async graphLabels(
    @Param('id') id: string,
    @Query() dto: GetGraphLabelsDto,
  ): Promise<GraphLabelsDto> {
    await this.requireEnabled();
    return this.service.getGraphLabels(id, {
      search: dto.search,
      limit: dto.limit,
    });
  }

  @Get(':id/graph')
  @ApiOperation({
    summary: 'Get the graph of one knowledge base',
    operationId: 'getGraph',
  })
  @ApiOkResponse({ type: GraphDto })
  async graph(
    @Param('id') id: string,
    @Query() dto: GetGraphDto,
  ): Promise<IGraphData> {
    await this.requireEnabled();
    return this.service.getGraph(id, {
      label: dto.label,
      maxDepth: dto.maxDepth,
      maxNodes: dto.maxNodes,
    });
  }

  @Get(':id/overview')
  @ApiOperation({
    summary: 'Source counts by status and type, and total size, in one read',
    operationId: 'getKnowledgeOverview',
  })
  @ApiOkResponse({ type: KnowledgeOverviewDto })
  async overview(@Param('id') id: string): Promise<KnowledgeOverviewDto> {
    await this.requireEnabled();
    return this.service.getOverview(id);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get one knowledge', operationId: 'getKnowledge' })
  async getOne(@Param('id') id: string) {
    await this.requireEnabled();
    return this.build.markOne(
      'knowledge',
      await this.service.getWithDerivedStatus(id),
    );
  }

  @Post()
  @ApiOperation({ summary: 'Create knowledge', operationId: 'createKnowledge' })
  async create(@Body() dto: CreateKnowledgeDto) {
    await this.requireEnabled();
    return this.service.create(dto);
  }

  @Put(':id')
  @ChangesAssistantIngredient('knowledge', 'id')
  @ApiOperation({
    summary:
      'Update knowledge. A base the Ranch assistant retrieves from is the Owner’s to change, index or delete, and so are its sources: 403 ASSISTANT_BUILT_FROM for anybody else (CLEAN-271).',
    operationId: 'updateKnowledge',
  })
  async update(@Param('id') id: string, @Body() dto: UpdateKnowledgeDto) {
    await this.requireEnabled();
    return this.build.markOne('knowledge', await this.service.update(id, dto));
  }

  @Delete(':id')
  @ChangesAssistantIngredient('knowledge', 'id')
  @ApiOperation({
    summary:
      'Delete knowledge. The base is deleted only when the retrieval index confirmed that it holds nothing of its sources any more; otherwise 503 INDEX_DELETE_UNCONFIRMED with the reason, and the base, its instance and its files stay (RANCH-79). A large base usually takes two requests: the first starts the removal. `force=true` deletes without that confirmation and is the Owner’s alone: 403 FORCED_DELETE_OWNER_ONLY for anybody else.',
    operationId: 'deleteKnowledge',
  })
  @ApiQuery({
    name: 'force',
    required: false,
    type: Boolean,
    description:
      'Owner only. Delete the base even when the index did not confirm; what the index still holds stays there.',
  })
  @HttpCode(204)
  async remove(
    @Param('id') id: string,
    @Req() req: Request & { user?: IAuthTokenPayload },
    @Query('force') force?: string,
  ) {
    // No `requireEnabled` here, unlike the routes around it. A knowledge
    // service that is switched off is an index that does not answer, and the
    // deletion says that itself: 503 INDEX_DELETE_UNCONFIRMED, the code the
    // console offers the Owner's forced delete on. The gate's own 503 has no
    // code, so the one case the forced delete exists for had no way to it.
    // A base that holds nothing in the index is deleted either way.
    await this.service.delete(id, {
      force: force === 'true',
      byOwner: AssistantBuildService.isOwner(req.user),
    });
  }

  @Post(':id/index')
  @ChangesAssistantIngredient('knowledge', 'id')
  @ApiOperation({ summary: 'Start indexing', operationId: 'indexKnowledge' })
  @HttpCode(202)
  async startIndex(@Param('id') id: string) {
    await this.requireEnabled();
    await this.service.startIndex(id);
    return { ok: true };
  }

  @Post(':id/query')
  @ApiOperation({
    summary: 'Query knowledge (LLM-generated answer)',
    operationId: 'queryKnowledge',
  })
  @ApiOkResponse({ type: KnowledgeQueryResultDto })
  async query(@Param('id') id: string, @Body() dto: QueryKnowledgeDto) {
    await this.requireEnabled();
    return this.service.query(id, dto.query, dto.mode, dto.topK);
  }
}
