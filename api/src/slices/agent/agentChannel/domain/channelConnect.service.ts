import {
  BadRequestException,
  Inject,
  Injectable,
  forwardRef,
} from '@nestjs/common';
import { IBridleGateway } from '#/bridle/domain/bridle.gateway';
import { IAgentChannelGateway } from './agentChannel.gateway';
import type {
  IAgentChannel,
  IAgentChannelSave,
  IChannelCaller,
} from './agentChannel.types';
import { ChannelCheckService } from './channelCheck.service';

export interface IChannelsSaved {
  /** The connected channels after the save, as the gateway reads them. */
  channels: IAgentChannel[];
  /** The request named admin chat ids and its caller may not set them. */
  adminIdsLeftOut: boolean;
}

/**
 * Admin chat ids as they are stored: one comma between ids and nothing
 * else, because the runtime splits on commas and does not trim. Typed, they
 * are digits, a minus, commas and spaces; anything else is refused.
 */
export function adminIdsAsStored(typed: string): string {
  const ids = typed.split(/[\s,]+/).filter(Boolean);
  if (!ids.every((id) => /^-?\d+$/.test(id))) {
    throw new BadRequestException(
      'Admin chat ids are whole numbers separated by commas; a group’s number starts with a minus.',
    );
  }
  return ids.join(',');
}

/**
 * What a save of an agent's channels does, for the route and for the
 * assistant's tool alike (RANCH-126). The two used to call the gateway each
 * on its own, so a rule added to one was missing from the other.
 *
 * - A new token is checked with Telegram before anything is stored; a
 *   refusal (`ChannelRefusal`) changes nothing. An empty token keeps the
 *   stored one and calls nobody.
 * - The bot's name is the username Telegram gave at that check. A name in
 *   the request never gets here.
 * - Admin chat ids decide who is let in, which is an operator's: from a
 *   caller who is not one the field is dropped and what is stored stays.
 * - Once the file is in storage, the running agent is told `channels_saved`
 *   where its runtime takes it, and reads its channel folder again: a
 *   running agent otherwise writes its own copy of the file back over a
 *   token replaced, or a bot disconnected, before its restart.
 */
@Injectable()
export class ChannelConnectService {
  constructor(
    private readonly channels: IAgentChannelGateway,
    private readonly check: ChannelCheckService,
    // forwardRef: BridleModule reaches this module through AgentModule.
    @Inject(forwardRef(() => IBridleGateway))
    private readonly hub: IBridleGateway,
  ) {}

  async save(
    agentId: string,
    requested: readonly IAgentChannelSave[],
    caller: IChannelCaller,
  ): Promise<IChannelsSaved> {
    let adminIdsLeftOut = false;
    const toSave: IAgentChannelSave[] = [];
    // One bot per messenger: the last entry of a type is the one saved, so
    // it is the one checked.
    const lastOfEachType = new Map(requested.map((c) => [c.type, c])).values();
    for (const channel of lastOfEachType) {
      let adminIds: string | undefined;
      // `null` is how a client spells "left out": the stored ids stay.
      if (channel.config.adminIds != null) {
        if (caller.isOperator) {
          adminIds = adminIdsAsStored(channel.config.adminIds);
        } else {
          adminIdsLeftOut = true;
        }
      }
      const botToken = (channel.config.botToken ?? '').trim();
      const botName = botToken
        ? (
            await this.check.checkToSave(botToken, {
              accountKey: caller.accountKey,
              agentId,
            })
          ).username
        : undefined;
      toSave.push({
        type: channel.type,
        config: { botToken: botToken || undefined, botName, adminIds },
      });
    }
    // Every check passed: only now is anything written.
    const channels = await this.channels.setForAgent(agentId, toSave);
    // After the write: the runtime reads at once.
    this.hub.notifyChannelsSaved(agentId);
    return { channels, adminIdsLeftOut };
  }
}
