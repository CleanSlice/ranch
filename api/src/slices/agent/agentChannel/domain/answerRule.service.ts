import { Injectable } from '@nestjs/common';
import type { IAgentData } from '#/agent/agent/domain';
import {
  type AnswerRuleChoiceTypes,
  ruleOfStore,
} from '#/agent/agent/domain/answerRule';
import { ShareLinkService } from '#/agent/shareLink/domain/shareLink.service';
import { IAgentChannelGateway } from './agentChannel.gateway';
import type { IAgentAnswers } from './agentChannel.types';

/** As much of the agent as the rule of who it answers depends on. */
export type IAnswerRuleAgent = Pick<IAgentData, 'id' | 'isPublic'>;

/**
 * Who an agent answers, for the route and for the assistant's tool alike
 * (RANCH-126). Until now this was a command typed into the agent's chat,
 * which no console could see.
 *
 * - The rule is read from the agent's own store, where the runtime keeps
 *   it. Storage can be about 30 s behind a running agent whose
 *   administrator has just changed it from chat.
 * - A choice is not written there: a running instance writes its own copy
 *   of the store back, so the write would be undone. It is recorded beside
 *   the channel files, and the agent's next start writes it once the old
 *   instance is gone (`AgentDeployService`). Until then it reads as `chosen`.
 * - The rule is the agent's, not the bot's, and `alsoDecides` says whether
 *   the agent has an embed and a share link. An embed's visitors are put to
 *   the rule. A share link's are never asked for a code (RANCH-148, a
 *   runtime older than 0.46.0 still asks): under "everyone" they are
 *   answered as everyone else is, under any other rule as guests with fewer
 *   tools.
 */
@Injectable()
export class AnswerRuleService {
  constructor(
    private readonly channels: IAgentChannelGateway,
    private readonly shareLinks: ShareLinkService,
  ) {}

  async read(agent: IAnswerRuleAgent): Promise<IAgentAnswers> {
    const [store, chosen, shareLink] = await Promise.all([
      this.channels.getAccessStore(agent.id),
      this.channels.getChosenRule(agent.id),
      this.shareLinks.getState(agent.id),
    ]);
    return {
      ...ruleOfStore(store),
      ...(chosen ? { chosen } : {}),
      alsoDecides: { shareLink: shareLink.active, embed: agent.isPublic },
    };
  }

  /** Records the choice and answers what the read does. */
  async choose(
    agent: IAnswerRuleAgent,
    rule: AnswerRuleChoiceTypes,
  ): Promise<IAgentAnswers> {
    await this.channels.setChosenRule(agent.id, rule);
    return this.read(agent);
  }
}
