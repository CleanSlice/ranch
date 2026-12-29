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
}
