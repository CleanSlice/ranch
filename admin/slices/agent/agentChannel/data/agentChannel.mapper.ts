import type { AgentChannelDto } from '#api/data/repositories/api/types.gen';
import type {
  IAgentChannel,
  IAgentChannelInput,
} from '../domain/agentChannel.types';

/**
 * Maps the agent-channels API onto the domain shape. A channel is read with
 * `botTokenSet` and written with an optional `botToken`: the token is
 * write-only for everybody (CLEAN-275). The mapper keeps `#api` types out of
 * the domain and drops malformed channels defensively.
 */
export class AgentChannelMapper {
  toList(raw: unknown): IAgentChannel[] {
    if (!Array.isArray(raw)) return [];
    return raw
      .map((item) => this.toChannel(item))
      .filter((c): c is IAgentChannel => c !== null);
  }

  /** An empty token is sent as none: the stored one is kept. */
  toDtoList(channels: IAgentChannelInput[]): AgentChannelDto[] {
    return channels.map((c) => {
      const botToken = c.config.botToken?.trim();
      return {
        type: c.type,
        config: {
          ...(botToken ? { botToken } : {}),
          botName: c.config.botName,
          adminIds: c.config.adminIds,
        },
      };
    });
  }

  /**
   * What was just submitted, as a page shows it, for an answer that came back
   * empty. Every channel the API accepts holds a token: an existing one kept
   * its own, a new one was refused without one.
   */
  toSubmittedViews(channels: IAgentChannelInput[]): IAgentChannel[] {
    return channels.map((c) => ({
      type: c.type,
      config: {
        botTokenSet: true,
        botName: c.config.botName,
        adminIds: c.config.adminIds,
      },
    }));
  }

  private toChannel(raw: unknown): IAgentChannel | null {
    if (!raw || typeof raw !== 'object') return null;
    const o = raw as Record<string, unknown>;
    if (o.type !== 'telegram') return null;
    const config =
      o.config && typeof o.config === 'object'
        ? (o.config as Record<string, unknown>)
        : {};
    return {
      type: 'telegram',
      config: {
        botTokenSet: config.botTokenSet === true,
        botName: typeof config.botName === 'string' ? config.botName : undefined,
        adminIds: typeof config.adminIds === 'string' ? config.adminIds : undefined,
      },
      // Status is read-only wire data — toDtoList deliberately drops it.
      connected: typeof o.connected === 'boolean' ? o.connected : null,
      statusReason: typeof o.statusReason === 'string' ? o.statusReason : null,
      statusUpdatedAt:
        typeof o.statusUpdatedAt === 'number' ? o.statusUpdatedAt : null,
    };
  }
}
