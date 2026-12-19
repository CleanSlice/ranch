import {
  Body,
  Controller,
  Delete,
  ForbiddenException,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import {
  ApiForbiddenResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { IAgentGateway } from '#/agent/agent/domain';
import { ManagesAgent } from '#/agent/agent/guards';
import { AgentPermissionService } from '#/agent/agent/domain/agentPermission.service';
import type { IAuthTokenPayload } from '#/user/auth/domain';
import { UserRoleTypes } from '#/user/user/domain';
import {
  ISecretGateway,
  keptForOthers,
  PERSONAL_SECRET_CODE,
  personalSecretRefusal,
  personalStoreRefusal,
} from './domain';
import type { ISecretWriter } from './domain';
import { isSecretSet } from '#/setup/writeOnly';
import {
  SecretListDto,
  SetSecretDto,
  DeleteSecretDto,
  ReplaceSecretsDto,
} from './dtos';

const NOT_YOURS_DOC =
  'SUBJECT_NOT_YOURS: the name is a connection another person signed in to ' +
  '(mcpOauth:<server>:<person>). That person and the Owner write it; ' +
  'nothing was changed.';

// Admin by the default of the role guard, and only for an agent the caller
// may manage (CLEAN-232): reads included, so an Admin cannot list the Ranch
// admin agent's secrets, let alone change them.
//
// Managing the agent is not owning what other people keep on it (RANCH-79):
// a connection a person signed in to is written by that person and by the
// Owner, on the three writing routes alike (`domain/personalSecret.ts`).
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
  @ApiForbiddenResponse({ description: NOT_YOURS_DOC })
  async set(
    @Param('agentId') agentId: string,
    @Body() body: SetSecretDto,
    @Req() req: Request,
  ): Promise<SecretListDto> {
    await this.requireAgent(agentId);
    this.requireOwnName(body.key, agentId, writerOf(req));
    await this.secretGateway.set(agentId, body.key, body.value);
    return this.buildList(agentId);
  }

  @Delete()
  @ApiOperation({
    summary:
      'Delete a secret for an agent. No-op if the key does not exist. Returns the full secret list.',
  })
  @ApiOkResponse({ type: SecretListDto })
  @ApiForbiddenResponse({ description: NOT_YOURS_DOC })
  async delete(
    @Param('agentId') agentId: string,
    @Body() body: DeleteSecretDto,
    @Req() req: Request,
  ): Promise<SecretListDto> {
    await this.requireAgent(agentId);
    this.requireOwnName(body.key, agentId, writerOf(req));
    await this.secretGateway.delete(agentId, body.key);
    return this.buildList(agentId);
  }

  @Post('replace')
  @ApiOperation({
    summary:
      "Atomic full-store replace. Mirrors AWS Secrets Manager's plaintext-edit semantics — the whole agent secret store becomes the supplied object, except that connections other people signed in to are kept unless the Owner replaces. Returns the full secret list.",
  })
  @ApiOkResponse({ type: SecretListDto })
  @ApiForbiddenResponse({ description: NOT_YOURS_DOC })
  async replace(
    @Param('agentId') agentId: string,
    @Body() body: ReplaceSecretsDto,
    @Req() req: Request,
  ): Promise<SecretListDto> {
    await this.requireAgent(agentId);
    const writer = writerOf(req);
    const refusal = personalStoreRefusal(body.store, agentId, writer);
    if (refusal) throw notYours(refusal);
    // Leaving a name out must not delete what naming it could not: other
    // people's connections travel into the new store as they are.
    const kept = writer.owner
      ? {}
      : keptForOthers(await this.secretGateway.list(agentId), agentId, writer);
    await this.secretGateway.replaceAll(agentId, { ...body.store, ...kept });
    return this.buildList(agentId);
  }

  private requireOwnName(
    name: string,
    agentId: string,
    writer: ISecretWriter,
  ): void {
    const refusal = personalSecretRefusal(name, agentId, writer);
    if (refusal) throw notYours(refusal);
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

/**
 * Who is writing, from the bearer `JwtAuthGuard` verified: the person and
 * whether they are the Owner. A token that is no person owns no name.
 */
function writerOf(req: Request): ISecretWriter {
  const party = AgentPermissionService.callerOfBearer(
    (req as Request & { user?: IAuthTokenPayload })?.user,
  );
  if (party.kind !== 'person') return { owner: false, own: [] };
  return {
    owner: party.role === UserRoleTypes.Owner,
    own: [party.userId],
  };
}

const notYours = (message: string) =>
  new ForbiddenException({ code: PERSONAL_SECRET_CODE, message });
