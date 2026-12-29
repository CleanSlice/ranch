import type { AnswerRuleChoiceTypes } from '#/agent/agent/domain/answerRule';
import {
  IAgentChannel,
  IAgentChannelSave,
  IChannelsFile,
} from './agentChannel.types';

export abstract class IAgentChannelGateway {
  /** The connected channels, tokens included. Writes nothing. */
  abstract getForAgent(agentId: string): Promise<IAgentChannel[]>;
  /**
   * What is stored per messenger, a disconnect included: the per-channel
   * file, or the legacy single file for an agent configured long ago. Writes
   * nothing.
   */
  abstract getStored(agentId: string): Promise<IChannelsFile>;
  /**
   * The list is the whole set: a messenger left out is disconnected. A
   * field a channel leaves out stays as it is stored.
   */
  abstract setForAgent(
    agentId: string,
    channels: IAgentChannelSave[],
  ): Promise<IAgentChannel[]>;
  /**
   * The rule of who the agent answers that an operator chose and no start
   * has applied yet (RANCH-126); null when none waits. Writes nothing.
   */
  abstract getChosenRule(
    agentId: string,
  ): Promise<AnswerRuleChoiceTypes | null>;
  /**
   * Records the choice, in place of one that waited. The agent's next start
   * writes it into the agent's store and removes the record.
   */
  abstract setChosenRule(
    agentId: string,
    rule: AnswerRuleChoiceTypes,
  ): Promise<void>;
  /**
   * The text of the agent's own store of who is let in; null when it has
   * none yet. It can be about 30 s behind a running agent. Writes nothing.
   */
  abstract getAccessStore(agentId: string): Promise<string | null>;
}
