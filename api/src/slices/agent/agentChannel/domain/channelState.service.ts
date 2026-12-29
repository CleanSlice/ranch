import { Injectable } from '@nestjs/common';
import type { IAgentData } from '#/agent/agent/domain';
import { IAgentChannelGateway } from './agentChannel.gateway';
import type {
  ChannelStateTypes,
  IAgentChannelState,
  IChannelCaller,
} from './agentChannel.types';
import { AnswerRuleService } from './answerRule.service';
import { ChannelCheckService } from './channelCheck.service';

/** As much of the agent as the state read depends on. */
export type IChannelStateAgent = Pick<
  IAgentData,
  'id' | 'status' | 'lastDeployStartedAt' | 'isPublic'
>;

/**
 * What an agent's connections really are (RANCH-126). The runtime's own
 * report could not be false: its start does not fail on a bad token, so a
 * mistyped one showed as connected. This asks Telegram about each stored
 * token, once, and compares the time of the last save with the agent's last
 * deploy start, which is stamped before the deploy reads the channels.
 *
 * It writes nothing: a read that wrote the file could put an old token back
 * over one saved while it was asking.
 *
 * First match wins:
 *
 * | State | When |
 * |---|---|
 * | `refused` | Telegram refuses the stored token |
 * | `stopped` | the agent is stopped or failed |
 * | `waiting` | the agent is starting, or the save is later than its last start |
 * | `unchecked` | Telegram could not be asked, or the cap was reached |
 * | `connected` | otherwise |
 *
 * A disconnected bot goes on answering until the agent restarts: while that
 * removal is not taken it is listed as `waiting`, without a name.
 *
 * Who the agent answers is read with it, by `AnswerRuleService`, for whoever
 * manages the agent and with no bot connected too.
 */
@Injectable()
export class ChannelStateService {
  constructor(
    private readonly channels: IAgentChannelGateway,
    private readonly check: ChannelCheckService,
    private readonly answerRule: AnswerRuleService,
  ) {}

  async read(
    agent: IChannelStateAgent,
    caller: IChannelCaller,
  ): Promise<IAgentChannelState> {
    const telegram = (await this.channels.getStored(agent.id)).telegram;
    const answer: IAgentChannelState = {
      channels: [],
      answers: await this.answerRule.read(agent),
    };
    const down = agent.status === 'stopped' || agent.status === 'failed';
    // A row with no start on record has not started since the save either:
    // every deploy since the column exists stamps one.
    const savedAt = Date.parse(telegram?.savedAt ?? '');
    const notTaken =
      !Number.isNaN(savedAt) &&
      (!agent.lastDeployStartedAt ||
        savedAt > agent.lastDeployStartedAt.getTime());

    if (telegram?.removed) {
      if (!down && notTaken) {
        answer.channels.push({ type: 'telegram', state: 'waiting' });
      }
    } else if (telegram?.botToken) {
      const look = await this.check.look(telegram.botToken, {
        accountKey: caller.accountKey,
        agentId: agent.id,
      });
      const starting =
        agent.status === 'pending' || agent.status === 'deploying';
      const state: ChannelStateTypes =
        look.answer === 'refused'
          ? 'refused'
          : down
            ? 'stopped'
            : starting || notTaken
              ? 'waiting'
              : look.answer === 'unchecked'
                ? 'unchecked'
                : 'connected';
      answer.channels.push({
        type: 'telegram',
        state,
        // The username Telegram gives now, and only when it gave one.
        ...(look.answer === 'accepted' ? { botName: look.username } : {}),
      });
    }

    // The ids an operator will see again at the next connect: kept through
    // a disconnect, so answered with no bot connected too.
    if (caller.isOperator && telegram?.adminIds) {
      answer.adminIds = telegram.adminIds;
    }
    return answer;
  }
}
