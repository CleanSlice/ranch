import { writeOnly } from '#/setup/writeOnly';
import type { IAgentChannel, IChannelCaller } from './agentChannel.types';

/** A channel as it may leave the API: the bot token is write-only. */
export type IAgentChannelAsRead = Omit<IAgentChannel, 'config'> & {
  config: Omit<IAgentChannel['config'], 'botToken'> & { botTokenSet: boolean };
};

/**
 * A channel as a route or a tool answers it.
 *
 * To anybody, the Owner included (CLEAN-275): `botTokenSet` says whether a
 * token is stored, never the token. The pod still receives it as
 * `TELEGRAM_BOT_TOKEN`.
 *
 * To a viewer who is not an operator (RANCH-126): no admin chat ids. They
 * say who is let in to the bot, which is an operator's to decide and to
 * read. In a tool the viewer is the party the call is made for.
 */
export function agentChannelAsRead(
  channel: IAgentChannel,
  viewer: Pick<IChannelCaller, 'isOperator'>,
): IAgentChannelAsRead {
  const { adminIds, ...config } = writeOnly(channel.config, ['botToken']);
  return {
    ...channel,
    config: viewer.isOperator ? { ...config, adminIds } : config,
  };
}
