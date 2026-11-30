import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  NotFoundException,
} from '@nestjs/common';
import { ApiTags, ApiOperation, ApiOkResponse } from '@nestjs/swagger';
import { ChangesAssistantIngredient } from '#/agent/assistantBuild/guards';
import { AssistantBuildService } from '#/agent/assistantBuild/domain/assistantBuild.service';
import { ILlmGateway, ILlmHealthGateway, llmAsRead } from './domain';
import { keepUnlessGiven } from '#/setup/writeOnly';
import {
  CreateLlmCredentialDto,
  LlmCredentialDto,
  UpdateLlmCredentialDto,
  LlmHealthCheckResultDto,
} from './dtos';

@ApiTags('llms')
@Controller('llms')
export class LlmController {
  constructor(
    private gateway: ILlmGateway,
    private health: ILlmHealthGateway,
    private build: AssistantBuildService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'List all LLM credentials' })
  @ApiOkResponse({ type: [LlmCredentialDto] })
  async findAll() {
    // The key is write-only, for everybody (CLEAN-275): the list says
    // whether one is set.
    return this.build.mark(
      'llmCredential',
      (await this.gateway.findAll()).map(llmAsRead),
    );
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get LLM credential by ID' })
  @ApiOkResponse({ type: LlmCredentialDto })
  async findById(@Param('id') id: string) {
    const record = await this.gateway.findById(id);
    if (!record) throw new NotFoundException('LLM credential not found');
    return this.build.markOne('llmCredential', llmAsRead(record));
  }

  @Post()
  @ApiOperation({ summary: 'Create a new LLM credential' })
  @ApiOkResponse({ type: LlmCredentialDto })
  async create(@Body() dto: CreateLlmCredentialDto) {
    return this.build.markOne(
      'llmCredential',
      llmAsRead(await this.gateway.create(dto)),
    );
  }

  @Put(':id')
  @ChangesAssistantIngredient('llmCredential', 'id')
  @ApiOperation({
    summary:
      'Update an LLM credential. An omitted or empty apiKey keeps the stored key, which is never returned (CLEAN-275). The credential the Ranch assistant runs on is the Owner’s to change or delete: 403 ASSISTANT_BUILT_FROM for anybody else (CLEAN-271).',
  })
  @ApiOkResponse({ type: LlmCredentialDto })
  async update(@Param('id') id: string, @Body() dto: UpdateLlmCredentialDto) {
    const updated = await this.gateway.update(
      id,
      keepUnlessGiven(dto, ['apiKey']),
    );
    return this.build.markOne('llmCredential', llmAsRead(updated));
  }

  @Delete(':id')
  @ChangesAssistantIngredient('llmCredential', 'id')
  @ApiOperation({ summary: 'Delete an LLM credential' })
  remove(@Param('id') id: string) {
    return this.gateway.delete(id);
  }

  @Post(':id/health-check')
  @ApiOperation({
    summary: 'Health-check an LLM credential',
    operationId: 'healthCheckLlmCredential',
  })
  @ApiOkResponse({ type: LlmHealthCheckResultDto })
  async healthCheck(@Param('id') id: string): Promise<LlmHealthCheckResultDto> {
    const credential = await this.gateway.findById(id);
    if (!credential) throw new NotFoundException('LLM credential not found');
    return this.health.check(credential);
  }
}
