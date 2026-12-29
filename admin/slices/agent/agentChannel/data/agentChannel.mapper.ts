import type { AgentChannelDto } from '#api/data/repositories/api/types.gen';
import type {
  AnswerRule,
  IAgentAnswers,
  IAgentChannel,
  IAgentChannelInput,
  IAgentChannelState,
  IChannelState,
} from '../domain/agentChannel.types';

const asRecord = (raw: unknown): Record<string, unknown> =>
  raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};

const isAnswerRule = (raw: unknown): raw is AnswerRule =>
  raw === 'everyone' || raw === 'let_in';

const CHANNEL_STATES = ['connected', 'waiting', 'stopped', 'refused', 'unchecked'];
const isChannelState = (raw: unknown): raw is IChannelState['state'] =>
  typeof raw === 'string' && CHANNEL_STATES.includes(raw);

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

  /**
   * An empty token is sent as none: the stored one is kept. Admin chat ids
   * go as they are: none keeps the stored ids, an empty string clears them.
   */
  toDtoList(channels: IAgentChannelInput[]): AgentChannelDto[] {
    return channels.map((c) => {
      const botToken = c.config.botToken?.trim();
      return {
        type: c.type,
        config: {
          ...(botToken ? { botToken } : {}),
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
        adminIds: c.config.adminIds,
      },
    }));
  }

  /**
   * The state read. A state word this console does not know reads as
   * `unchecked`: the row then says it could not check, never Connected.
   */
  toState(raw: unknown): IAgentChannelState {
    const o = asRecord(raw);
    const channels = Array.isArray(o.channels) ? o.channels.map(asRecord) : [];
    return {
      channels: channels
        .filter((c) => c.type === 'telegram')
        .map((c) => ({
          type: 'telegram',
          state: isChannelState(c.state) ? c.state : 'unchecked',
          botName: typeof c.botName === 'string' ? c.botName : undefined,
        })),
      adminIds: typeof o.adminIds === 'string' ? o.adminIds : undefined,
      answers: this.toAnswers(o.answers),
    };
  }

  /** Who the agent answers. A rule that is neither of the two reads `other`. */
  toAnswers(raw: unknown): IAgentAnswers {
    const o = asRecord(raw);
    const also = asRecord(o.alsoDecides);
    return {
      rule: isAnswerRule(o.rule) ? o.rule : 'other',
      runtimeName: typeof o.runtimeName === 'string' ? o.runtimeName : undefined,
      chosen: isAnswerRule(o.chosen) ? o.chosen : undefined,
      alsoDecides: { shareLink: also.shareLink === true, embed: also.embed === true },
    };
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
    };
  }
}
