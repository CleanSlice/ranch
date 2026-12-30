import type { IAgentChannelGateway } from './agentChannel.gateway';
import type {
  IAgentChannel,
  IAgentChannelInput,
  IAgentChannelState,
} from './agentChannel.types';

/** Domain service for an agent's connections. The store keeps what it reads. */
export class AgentChannelService {
  constructor(private gateway: IAgentChannelGateway) {}

  fetchForAgent(agentId: string): Promise<IAgentChannel[]> {
    return this.gateway.fetchForAgent(agentId);
  }

  setForAgent(
    agentId: string,
    channels: IAgentChannelInput[],
  ): Promise<IAgentChannel[]> {
    return this.gateway.setForAgent(agentId, channels);
  }

  fetchState(agentId: string): Promise<IAgentChannelState> {
    return this.gateway.fetchState(agentId);
  }
}
