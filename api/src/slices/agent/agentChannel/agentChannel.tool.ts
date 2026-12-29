import { Injectable, Logger } from '@nestjs/common';
import { Request } from 'express';
import { z } from 'zod';
import { Tool, ToolAudience, ToolTopics } from '#mcp';
import type { IConditionallyListedTool } from '#/mcp/interfaces/conditional-listing.interface';
import {
  agentNotFound,
  callerAgentId,
  callerHoldsManageTools,
  callerIsOperator,
  callerPerson,
  manageCaller,
  ok,
  operatorOnly,
  type ToolResult,
} from '#/mcp/tooling';
import { IAgentGateway } from '#/agent/agent/domain';
import { AgentPermissionService } from '#/agent/agent/domain/agentPermission.service';
import { IAuthTokenPayload } from '#/user/auth/domain';
import { IAgentChannelGateway } from './domain/agentChannel.gateway';
import type { IChannelCaller } from './domain/agentChannel.types';
import { agentChannelAsRead } from './domain/agentChannelAsRead';
import { ChannelRefusal } from './domain/channelCheck.service';
import { ChannelConnectService } from './domain/channelConnect.service';
import { ChannelStateService } from './domain/channelState.service';

type AuthedRequest = Request & { user?: IAuthTokenPayload };

/** Same cap as `SetAgentChannelsDto` (`@ArrayMaxSize(8)`). */
const MAX_CHANNELS = 8;

/** What a person who is not an Owner or Admin is told about letting people in. */
const WHO_IS_LET_IN =
  'Who is let in to this bot is decided by an Owner or Admin.';

/** What the answer says when the call named admin chat ids for such a person. */
const ADMIN_IDS_LEFT_OUT =
  'adminIds were left out: admin chat ids are set by an Owner or Admin, and the stored ones were kept.';

// No `botName`: the bot's name is the username Telegram gives when the token
// is checked (RANCH-126). The dispatcher drops a key the schema does not
// declare, so one a model still sends is not refused.
const telegramChannel = z.object({
  type: z
    .literal('telegram')
    .describe('Channel type. v1 supports telegram only.'),
  config: z.object({
    botToken: z
      .string()
      .optional()
      .describe(
        'Telegram bot HTTP API token, issued by @BotFather. A new one is checked with Telegram before it is saved. Omit it to keep the stored token: it is never read back.',
      ),
    adminIds: z
      .string()
      .optional()
      .describe(
        'Telegram chat ids the runtime treats as bot admins, separated by commas: digits, and a minus for a group. Omit to keep the stored ids, pass an empty string to clear them. Set by an Owner or Admin only: for anybody else they are left out.',
      ),
  }),
});

type ChannelInput = z.infer<typeof telegramChannel>;

const agentIdParameter = z
  .string()
  .describe('Agent id, e.g. agent-abc123 (list_agents has them)');

/**
 * The agent's delivery channels, from the chat (CLEAN-109). Mirrors
 * `AgentChannelController`: the same gateway for the list, the same
 * `ChannelConnectService` for a save and `ChannelStateService` for the
 * state, so a rule of the route is a rule of the tool (RANCH-126). A plain
 * agent edits its own channels through the runtime's `channel_*` tools, not
 * this one.
 *
 * The controller trusts its caller to send an id that exists, because the
 * console only ever sends ids it listed. A model may not, and the gateway
 * treats a missing file as "no channels" — so a typo would read as an empty
 * set, and a write would create files under an agent that is not there. The
 * tool therefore resolves the agent first and names it in the answer.
 *
 * `manage-agent` (CLEAN-232): listed for whoever may manage at least one
 * agent, and each call asks `AgentPermissionService` about the agent it
 * names. One the caller may not manage is answered like one that is not
 * there.
 *
 * Every tool here refuses a person who manages the agent only through an
 * ability ticked in the assistant setting, the reads included (CLEAN-254,
 * RANCH-126): a channel is a bot somebody outside the Ranch controls. The
 * refusal is an `operatorOnly(` call written in each method, because the
 * spec that pins `CREATOR_OR_OPERATOR_TOOLS` reads this file's text.
 *
 * Whether the caller is an operator is the standing of the party the call
 * is made for, never of the assistant's own token: the agent's creator, a
 * User, neither sets nor reads admin chat ids here.
 */
@ToolAudience('manage-agent')
@Injectable()
export class AgentChannelTool implements IConditionallyListedTool {
  private readonly logger = new Logger(AgentChannelTool.name);

  constructor(
    private readonly channels: IAgentChannelGateway,
    private readonly agents: IAgentGateway,
    private readonly permission: AgentPermissionService,
    private readonly connect: ChannelConnectService,
    private readonly state: ChannelStateService,
  ) {}

  async isListedForRequest(httpRequest: Request): Promise<boolean> {
    return Promise.resolve(callerHoldsManageTools(httpRequest));
  }

  @Tool({
    name: 'get_agent_channels',
    topic: ToolTopics.AgentWorkspace,
    effect: 'read',
    title: 'Show delivery channels',
    template: 'Which channels is the agent «name» connected to?',
    description:
      'The messengers an agent is connected to (Telegram in v1): for each, ' +
      "that a bot token is stored (botTokenSet) and the bot's username as " +
      'Telegram gave it at the last save. Bot tokens are never returned, ' +
      'and admin chat ids only when the call is made for an Owner or Admin. ' +
      'This asks nobody: whether a connection works right now is ' +
      'check_agent_channels. Returns an empty list when nothing is ' +
      'connected. Takes the agent id — resolve a name with list_agents first.',
    parameters: z.object({ agentId: agentIdParameter }),
  })
  async getAgentChannels(
    { agentId }: { agentId: string },
    _context: unknown,
    httpRequest: AuthedRequest,
  ): Promise<ToolResult> {
    const agent = await this.permission.manageable(
      manageCaller(httpRequest),
      agentId,
    );
    if (!agent) return agentNotFound(httpRequest, agentId);
    const refusal = operatorOnly(
      httpRequest,
      agent,
      'Reading which messenger bot an agent is connected to',
    );
    if (refusal) return refusal;
    const viewer = this.callerOf(httpRequest);
    const channels = await this.channels.getForAgent(agentId);
    return ok({
      agentId: agent.id,
      agentName: agent.name,
      channels: channels.map((c) => agentChannelAsRead(c, viewer)),
    });
  }

  @Tool({
    name: 'check_agent_channels',
    topic: ToolTopics.AgentWorkspace,
    effect: 'read',
    title: "Check the agent's connections",
    template: 'Check whether the messenger bot of the agent «name» is working',
    description:
      "What each of an agent's messenger connections is right now. Asks " +
      'Telegram about the stored bot token and compares the last save with ' +
      "the agent's last start; changes nothing. state is one of: connected; " +
      'waiting (the agent is starting, or the bot was saved or disconnected ' +
      'after the agent last started: restart_agent applies it); stopped ' +
      '(the agent is stopped or failed); refused (Telegram no longer ' +
      'accepts the stored token: set_agent_channels with a new one); ' +
      'unchecked (Telegram could not be asked just now, or was asked too ' +
      'often: try again in a minute, and do not call it broken). botName ' +
      'is the username Telegram gives now. A disconnected bot the agent has ' +
      'not let go of yet is listed as waiting, without a name. adminIds are ' +
      'answered only when the call is made for an Owner or Admin. Never a ' +
      'token. Takes the agent id — resolve a name with list_agents first.',
    parameters: z.object({ agentId: agentIdParameter }),
  })
  async checkAgentChannels(
    { agentId }: { agentId: string },
    _context: unknown,
    httpRequest: AuthedRequest,
  ): Promise<ToolResult> {
    const agent = await this.permission.manageable(
      manageCaller(httpRequest),
      agentId,
    );
    if (!agent) return agentNotFound(httpRequest, agentId);
    const refusal = operatorOnly(
      httpRequest,
      agent,
      "Checking an agent's connection to a messenger bot",
    );
    if (refusal) return refusal;
    const state = await this.state.read(agent, this.callerOf(httpRequest));
    return ok({ agentId: agent.id, agentName: agent.name, ...state });
  }

  @Tool({
    name: 'set_agent_channels',
    topic: ToolTopics.AgentWorkspace,
    effect: 'write',
    title: 'Set delivery channels',
    template: 'Connect the agent «name» to «channel list»',
    description:
      "Replace the agent's delivery channels with exactly this list — a " +
      'channel left out is disconnected, and an empty list disconnects all. ' +
      'Read get_agent_channels first so nothing is dropped by accident. A ' +
      'new bot token is checked with Telegram before it is saved, and the ' +
      "bot's username is taken from Telegram. A refusal answers `error` " +
      'with a `code` and saves nothing: CHANNEL_TOKEN_SHAPE (not shaped ' +
      'like a token), CHANNEL_TOKEN_REFUSED (Telegram does not accept it), ' +
      'CHANNEL_BOT_IN_USE (the bot has a webhook set by another service), ' +
      'CHANNEL_CHECK_UNREACHABLE (Telegram could not be asked: try again ' +
      'later), RATE_LIMITED (too many checks: wait `retryAfterSec`). The ' +
      'token is stored and never echoed back; leave it out to keep the ' +
      'stored one. Admin chat ids are set by an Owner or Admin: for ' +
      'anybody else they are left out, the stored ones are kept, and the ' +
      'answer says so in `leftOut`. A running agent picks the change up on ' +
      'its next restart (restart_agent). Takes the agent id — resolve a ' +
      'name with list_agents first.',
    parameters: z.object({
      agentId: agentIdParameter,
      channels: z
        .array(telegramChannel)
        .max(MAX_CHANNELS)
        .describe(
          'The full set of channels. Pass [] to disconnect every channel.',
        ),
    }),
  })
  async setAgentChannels(
    { agentId, channels }: { agentId: string; channels: ChannelInput[] },
    _context: unknown,
    httpRequest: AuthedRequest,
  ): Promise<ToolResult> {
    const agent = await this.permission.manageable(
      manageCaller(httpRequest),
      agentId,
    );
    if (!agent) return agentNotFound(httpRequest, agentId);
    // A channel is a bot somebody outside the Ranch controls: its token
    // decides who may talk to the agent from a messenger, and where what
    // the agent says goes. An operator binds one, not a person the
    // assistant setting let in (CLEAN-254).
    const refusal = operatorOnly(
      httpRequest,
      agent,
      'Connecting an agent to a messenger bot, or disconnecting it',
    );
    if (refusal) return refusal;
    const caller = this.callerOf(httpRequest);
    let saved: Awaited<ReturnType<ChannelConnectService['save']>>;
    try {
      saved = await this.connect.save(agentId, channels, caller);
    } catch (e) {
      // A refusal is an answer, with the code the route gives. Anything
      // else escapes, and the MCP layer reports it as an error.
      if (!(e instanceof ChannelRefusal)) throw e;
      return ok({
        error: e.message,
        code: e.code,
        ...(e.retryAfterSec !== undefined
          ? { retryAfterSec: e.retryAfterSec }
          : {}),
      });
    }
    this.logger.log(
      `Channels set through MCP: agent=${agentId} types=${
        channels.map((c) => c.type).join(',') || 'none'
      }`,
    );
    return ok({
      message:
        channels.length === 0
          ? `Every channel of «${agent.name}» is now disconnected.`
          : `Channels of «${agent.name}» replaced.`,
      channels: saved.channels.map((c) => agentChannelAsRead(c, caller)),
      ...(saved.adminIdsLeftOut ? { leftOut: ADMIN_IDS_LEFT_OUT } : {}),
      note:
        'A running agent keeps its old channel settings until it restarts — ' +
        `restart_agent with id=${agentId} when the person is ready.`,
      ...(caller.isOperator ? {} : { whoIsLetIn: WHO_IS_LET_IN }),
    });
  }

  /**
   * Who the call is made for. The caps count by the person; when the
   * assistant acts for itself, by the calling agent. An operator is the
   * party's standing bounded by the token (`callerIsOperator`), never the
   * token's alone.
   */
  private callerOf(httpRequest: Request): IChannelCaller {
    return {
      accountKey:
        callerPerson(httpRequest)?.userId ??
        `agent:${callerAgentId(httpRequest) ?? 'unknown'}`,
      isOperator: callerIsOperator(httpRequest),
    };
  }
}
