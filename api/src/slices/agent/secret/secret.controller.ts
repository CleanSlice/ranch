import {
  Body,
  Controller,
  Delete,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import { ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IAgentGateway } from '#/agent/agent/domain';
import { ManagesAgent } from '#/agent/agent/guards';
import { ISecretGateway } from './domain';
import { isSecretSet } from '#/setup/writeOnly';
import {
  SecretListDto,
  SetSecretDto,
  DeleteSecretDto,
  ReplaceSecretsDto,
} from './dtos';

// Admin by the default of the role guard, and only for an agent the caller
// may manage (CLEAN-232): reads included, so an Admin cannot list the Ranch
// admin agent's secrets, let alone change them.
@ApiTags('secrets')
@Controller('agents/:agentId/secrets')
@ManagesAgent('agentId')
export class SecretController {
  constructor(
    private agentGateway: IAgentGateway,
    private secretGateway: ISecretGateway,
  ) {}

  @Get()
  @ApiOperation({
    summary:
      'List the secrets stored for an agent: names, whether each holds a value, and when it changed. Values are write-only, for everybody (CLEAN-275). AWS source pulls from AWS Secrets Manager (aws_secret_prefix/<agentId>); file source lists S3 under agents/<agentId>/data/secrets/.',
  })
  @ApiOkResponse({ type: SecretListDto })
  async list(@Param('agentId') agentId: string): Promise<SecretListDto> {
    return this.buildList(agentId);
  }

  @Put()
  @ApiOperation({
    summary:
      'Create or update a secret for an agent (upsert). Returns the full secret list, without values.',
  })
  @ApiOkResponse({ type: SecretListDto })
  async set(
    @Param('agentId') agentId: string,
    @Body() body: SetSecretDto,
  ): Promise<SecretListDto> {
    await this.requireAgent(agentId);
    await this.secretGateway.set(agentId, body.key, body.value);
    return this.buildList(agentId);
  }

  @Delete()
  @ApiOperation({
    summary:
      'Delete a secret for an agent. No-op if the key does not exist. Returns the full secret list.',
  })
  @ApiOkResponse({ type: SecretListDto })
  async delete(
    @Param('agentId') agentId: string,
    @Body() body: DeleteSecretDto,
  ): Promise<SecretListDto> {
    await this.requireAgent(agentId);
    await this.secretGateway.delete(agentId, body.key);
    return this.buildList(agentId);
  }

  @Post('replace')
  @ApiOperation({
    summary:
      "Atomic full-store replace. Mirrors AWS Secrets Manager's plaintext-edit semantics — the whole agent secret store becomes the supplied object. Returns the full secret list.",
  })
  @ApiOkResponse({ type: SecretListDto })
  async replace(
    @Param('agentId') agentId: string,
    @Body() body: ReplaceSecretsDto,
  ): Promise<SecretListDto> {
    await this.requireAgent(agentId);
    await this.secretGateway.replaceAll(agentId, body.store);
    return this.buildList(agentId);
  }

  private async requireAgent(agentId: string): Promise<void> {
    const agent = await this.agentGateway.findById(agentId);
    if (!agent) throw new NotFoundException('Agent not found');
  }

  private async buildList(agentId: string): Promise<SecretListDto> {
    await this.requireAgent(agentId);
    const data = await this.secretGateway.list(agentId);
    return {
      provider: data.provider,
      // Names and whether each is set: a value goes in and never comes
      // out (CLEAN-275).
      secrets: data.secrets.map((s) => ({
        name: s.name,
        set: isSecretSet(s.value),
        updatedAt: s.updatedAt ? s.updatedAt.toISOString() : null,
      })),
    };
  }
}
