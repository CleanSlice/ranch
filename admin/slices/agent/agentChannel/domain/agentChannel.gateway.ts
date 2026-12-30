import type {
  AnswerRule,
  IAgentAnswers,
  IAgentChannel,
  IAgentChannelInput,
  IAgentChannelState,
} from './agentChannel.types';

/**
 * Contract for an agent's channel configuration. Implemented by
 * `AgentChannelGateway` in the data layer.
 */
export abstract class IAgentChannelGateway {
  abstract fetchForAgent(agentId: string): Promise<IAgentChannel[]>;
  /**
   * A refused save throws an Error with the server's sentence and its `code`
   * (`CHANNEL_TOKEN_REFUSED`, …); nothing was stored.
   */
  abstract setForAgent(
    agentId: string,
    channels: IAgentChannelInput[],
  ): Promise<IAgentChannel[]>;
  /**
   * What each connection is right now, the admin chat ids the API holds and
   * who the agent answers. The API asks Telegram, once per call: read it when
   * the screen opens and after a save, never on a timer. A read that failed
   * throws.
   */
  abstract fetchState(agentId: string): Promise<IAgentChannelState>;
  /**
   * Records who the agent answers; it takes the choice at its next start.
   * A refusal throws as a refused save does.
   */
  abstract setAnswers(agentId: string, rule: AnswerRule): Promise<IAgentAnswers>;
}
