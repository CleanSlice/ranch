import type { IAgentChannel, IAgentChannelInput } from './agentChannel.types';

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
   * The admin chat ids the API holds for the agent, with no bot connected
   * too: the ids its next connection gets. None when there are none, and
   * when the read was refused or failed.
   */
  abstract fetchAdminIds(agentId: string): Promise<string | undefined>;
}
