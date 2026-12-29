import { Injectable } from '@nestjs/common';
import {
  IAgentChannel,
  IAgentChannelSave,
  IChannelsFile,
} from '../domain/agentChannel.types';

@Injectable()
export class AgentChannelMapper {
  // Object → array. Iterates known types so unknown keys in the file
  // (added by future runtime versions ahead of the API) don't blow up.
  // Tombstoned entries are omitted.
  fileToArray(file: IChannelsFile): IAgentChannel[] {
    const out: IAgentChannel[] = [];
    const telegram = file.telegram;
    if (telegram?.botToken && !telegram.removed) {
      out.push({
        type: 'telegram',
        config: {
          botToken: telegram.botToken,
          botName: telegram.botName,
          adminIds: telegram.adminIds,
        },
      });
    }
    return out;
  }

  // Array → object. Last-wins per type — runtime allows one bot per
  // platform and the DTO already caps the array length.
  arrayToFile(channels: IAgentChannelSave[]): {
    telegram?: IAgentChannelSave['config'];
  } {
    const file: { telegram?: IAgentChannelSave['config'] } = {};
    for (const ch of channels) {
      if (ch.type === 'telegram') {
        file.telegram = {
          botToken: ch.config.botToken,
          botName: ch.config.botName,
          adminIds: ch.config.adminIds,
        };
      }
    }
    return file;
  }
}
