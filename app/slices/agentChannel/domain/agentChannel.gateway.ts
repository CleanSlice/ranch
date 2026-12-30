import type {
  IAgentChannel,
  IAgentChannelInput,
  IAgentChannelState,
} from './agentChannel.types';

/**
 * Contract for an agent's connections, as whoever manages the agent reaches
 * them (specs/055-agent-connections/contracts/api.md). Implemented by
 * `AgentChannelGateway`. Every method throws `AgentChannelRefusal` when the
 * API refuses or does not answer. The rule of who the agent answers has a
 * route too; it is an operator's and is not here.
 */
export abstract class IAgentChannelGateway {
  /** The connected messengers. Calls no provider. */
  abstract fetchForAgent(agentId: string): Promise<IAgentChannel[]>;
  /** Replaces the whole set; a new token is checked first. Answers the list. */
  abstract setForAgent(
    agentId: string,
    channels: IAgentChannelInput[],
  ): Promise<IAgentChannel[]>;
  /** Asks the provider about each stored token, once. */
  abstract fetchState(agentId: string): Promise<IAgentChannelState>;
}
