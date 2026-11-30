import { writeOnly } from '#/setup/writeOnly';
import type { IAgentChannel } from './agentChannel.types';

/** A channel as it may leave the API: the bot token is write-only. */
export type IAgentChannelAsRead = Omit<IAgentChannel, 'config'> & {
  config: Omit<IAgentChannel['config'], 'botToken'> & { botTokenSet: boolean };
};

/**
 * A channel as a route or a tool answers it, to anybody, the Owner included
 * (CLEAN-275): `botTokenSet` says whether a token is stored, never the
 * token. The pod still receives it as `TELEGRAM_BOT_TOKEN`.
 */
export function agentChannelAsRead(
  channel: IAgentChannel,
): IAgentChannelAsRead {
  return { ...channel, config: writeOnly(channel.config, ['botToken']) };
}
