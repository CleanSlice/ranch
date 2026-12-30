import {
  Body,
  Controller,
  Get,
  HttpException,
  HttpStatus,
  NotFoundException,
  Param,
  Put,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiConflictResponse,
  ApiOkResponse,
  ApiOperation,
  ApiResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { IAgentChannelGateway } from './domain/agentChannel.gateway';
import { agentChannelAsRead } from './domain/agentChannelAsRead';
import type { IChannelCaller } from './domain/agentChannel.types';
import { AnswerRuleService } from './domain/answerRule.service';
import {
  ChannelRefusal,
  type ChannelRefusalCodeTypes,
} from './domain/channelCheck.service';
import { ChannelConnectService } from './domain/channelConnect.service';
import { ChannelStateService } from './domain/channelState.service';
import {
  AgentAnswersDto,
  AgentChannelStateDto,
  AgentChannelViewDto,
  ChannelRefusalDto,
  SetAgentAnswerRuleDto,
  SetAgentChannelsDto,
} from './dtos';
import { JwtAuthGuard, Roles, RolesGuard } from '#/user/auth/guards';
import {
  highestPersonRole,
  type IAuthTokenPayload,
} from '#/user/auth/domain/auth.types';
import { UserRoleTypes, hasAtLeastRole } from '#/user/user/domain';
import { IAgentGateway } from '#/agent/agent/domain';
import { ManagesAgent } from '#/agent/agent/guards';

type AuthedRequest = Request & { user?: IAuthTokenPayload };

/**
 * The person behind a console request, as the channel services read them:
 * whose caps a check counts against, and whether they are an operator. A
 * bearer that is not a person does not pass the role guard; read here it is
 * nobody's and no operator.
 */
export function channelCallerOf(req: AuthedRequest): IChannelCaller {
  const sub = typeof req?.user?.sub === 'string' ? req.user.sub : '';
  const role = sub.startsWith('agent:')
    ? null
    : highestPersonRole(req?.user?.roles);
  return {
    accountKey: sub || 'unknown',
    isOperator: role !== null && hasAtLeastRole(role, UserRoleTypes.Admin),
  };
}

/**
 * Every status is below 500 on purpose: each refusal is an answer the
 * feature expects, and the error rules report every 5xx. An installation
 * with no way out to Telegram would otherwise report every attempt.
 */
const REFUSAL_STATUS: Record<ChannelRefusalCodeTypes, HttpStatus> = {
  CHANNEL_TOKEN_SHAPE: HttpStatus.BAD_REQUEST,
  CHANNEL_TOKEN_REFUSED: HttpStatus.BAD_REQUEST,
  CHANNEL_BOT_IN_USE: HttpStatus.CONFLICT,
  CHANNEL_CHECK_UNREACHABLE: HttpStatus.FAILED_DEPENDENCY,
  RATE_LIMITED: HttpStatus.TOO_MANY_REQUESTS,
};

/**
 * A refused save as its HTTP answer, `{ code, message }`; anything else is
 * handed back as it came. A full cap also says how long to wait, in the
 * body and in `Retry-After`, as the share limits and the chat do.
 */
export function channelRefusalToHttp(err: unknown, res: Response): unknown {
  if (!(err instanceof ChannelRefusal)) return err;
  const body: ChannelRefusalDto = { code: err.code, message: err.message };
  if (err.retryAfterSec !== undefined) {
    res.setHeader('Retry-After', String(err.retryAfterSec));
    body.retryAfterSec = err.retryAfterSec;
  }
  return new HttpException(body, REFUSAL_STATUS[err.code]);
}

// Channels hold bot tokens and decide who an agent answers: every route is
// for an agent the caller may manage, the reads included (CLEAN-232).
//
// The read, the save and the state read are open to the role User
// (RANCH-126): with `@ManagesAgent` that is the agent's creator and nobody
// else among Users. What they read and may set is reduced by the services
// (`channelCallerOf`): no admin chat ids. There is no gate by what the
// agent's runtime can do: a bot that answers only people let in opens nothing.
@ApiTags('agents')
@ApiBearerAuth()
@Controller('agents')
@UseGuards(JwtAuthGuard, RolesGuard)
@ManagesAgent('id')
export class AgentChannelController {
  constructor(
    private gateway: IAgentChannelGateway,
    private connect: ChannelConnectService,
    private state: ChannelStateService,
    private answerRule: AnswerRuleService,
    private agents: IAgentGateway,
  ) {}

  @Get(':id/channels')
  @Roles(UserRoleTypes.Owner, UserRoleTypes.Admin, UserRoleTypes.User)
  @ApiOperation({
    operationId: 'getAgentChannels',
    summary:
      "List the agent's connected channels: for each, whether a bot token is stored, the bot's username as Telegram gave it when the token was last saved and, for an Owner or Admin, the admin chat ids. Calls nobody and writes nothing; what a connection is right now is GET /agents/{id}/channels/state. Config comes from agents/{id}/data/channels/<type>.json in S3 — the runtime's per-channel layout, mutated by its channel_* tools (falls back read-only to the pre-split data/channels.json for agents configured before the convergence). Returns [] when nothing is connected. Always fresh, no caching.",
  })
  @ApiOkResponse({ type: AgentChannelViewDto, isArray: true })
  async getChannels(@Param('id') id: string, @Req() req: AuthedRequest) {
    // The bot token is write-only, for everybody (CLEAN-275).
    const viewer = channelCallerOf(req);
    const channels = await this.gateway.getForAgent(id);
    return channels.map((channel) => agentChannelAsRead(channel, viewer));
  }

  @Put(':id/channels')
  @Roles(UserRoleTypes.Owner, UserRoleTypes.Admin, UserRoleTypes.User)
  @ApiOperation({
    operationId: 'setAgentChannels',
    summary:
      "Replace the agent's channels. A new botToken is checked with Telegram before it is saved, and the bot's username is taken from that check; a refusal answers { code, message } and changes nothing. A channel's botToken omitted or empty keeps the stored token; the answer says botTokenSet, never the token (CLEAN-275). adminIds omitted keeps the stored ids, an empty string clears them; from a caller who is not an Owner or Admin they are dropped and the stored ids kept. Writes agents/{id}/data/channels/<type>.json (read-modify-write — the runtime-owned group registry in the same file is preserved). Body is the exhaustive list — anything omitted is tombstoned (removed: true, its admin chat ids kept, and forgetBefore set to the time of the disconnect, before which the runtime forgets the people let in over that messenger), never deleted, so a restart can't resurrect it from stale pod env vars. Pass [] to clear. After the save a running agent whose runtime named messenger_access is told channels_saved and takes the token or the removal at once; on any other runtime panel-side changes reach a running agent on its next restart (env re-injection at pod submit). Agent-side (chat tool) changes apply immediately.",
  })
  @ApiOkResponse({ type: AgentChannelViewDto, isArray: true })
  @ApiBadRequestResponse({
    type: ChannelRefusalDto,
    description: 'CHANNEL_TOKEN_SHAPE or CHANNEL_TOKEN_REFUSED',
  })
  @ApiConflictResponse({
    type: ChannelRefusalDto,
    description: 'CHANNEL_BOT_IN_USE',
  })
  @ApiResponse({
    status: HttpStatus.FAILED_DEPENDENCY,
    type: ChannelRefusalDto,
    description: 'CHANNEL_CHECK_UNREACHABLE',
  })
  @ApiTooManyRequestsResponse({
    type: ChannelRefusalDto,
    description: 'RATE_LIMITED, with Retry-After',
  })
  async setChannels(
    @Param('id') id: string,
    @Body() dto: SetAgentChannelsDto,
    @Req() req: AuthedRequest,
    @Res({ passthrough: true }) res: Response,
  ) {
    const caller = channelCallerOf(req);
    try {
      // The same service the assistant's tool calls (RANCH-126).
      const saved = await this.connect.save(id, dto.channels, caller);
      return saved.channels.map((channel) =>
        agentChannelAsRead(channel, caller),
      );
    } catch (err) {
      throw channelRefusalToHttp(err, res);
    }
  }

  @Get(':id/channels/state')
  @Roles(UserRoleTypes.Owner, UserRoleTypes.Admin, UserRoleTypes.User)
  @ApiOperation({
    operationId: 'getAgentChannelState',
    summary:
      "What each of the agent's connections is right now. Asks Telegram about each stored bot token, once, and compares the time of the last save with the agent's last start; writes nothing. Over the cap a channel reads unchecked: this route does not answer 429. A bot that was disconnected and whose removal the agent has not taken yet is listed as waiting, without a name. adminIds are for an Owner or Admin, and are answered with no bot connected too.",
  })
  @ApiOkResponse({ type: AgentChannelStateDto })
  async getChannelState(
    @Param('id') id: string,
    @Req() req: AuthedRequest,
  ): Promise<AgentChannelStateDto> {
    const agent = await this.agents.findById(id);
    if (!agent) throw new NotFoundException('Agent not found');
    return this.state.read(agent, channelCallerOf(req));
  }

  // An Owner's and an Admin's in every pull request of RANCH-126: under
  // "everyone" the agent talks to people nobody chose. An agent's creator
  // reads the rule in the state read and does not change it.
  @Put(':id/channels/answers')
  @Roles(UserRoleTypes.Owner, UserRoleTypes.Admin)
  @ApiOperation({
    operationId: 'setAgentAnswerRule',
    summary:
      "Choose who the agent answers: everyone who writes, or only people let in. The rule is the agent's, so the visitors of its embed are put to it as well; the visitors of its share link are never asked for a code, and are answered as guests with fewer tools unless the rule is everyone. The choice is recorded, not applied: the agent takes it at its next start, once its previous instance is gone, and until then the answer and GET /agents/{id}/channels/state carry it as chosen. Answers the answers object of that read.",
  })
  @ApiOkResponse({ type: AgentAnswersDto })
  async setAnswerRule(
    @Param('id') id: string,
    @Body() dto: SetAgentAnswerRuleDto,
  ): Promise<AgentAnswersDto> {
    const agent = await this.agents.findById(id);
    if (!agent) throw new NotFoundException('Agent not found');
    // The same service the assistant's tool calls.
    return this.answerRule.choose(agent, dto.rule);
  }
}
