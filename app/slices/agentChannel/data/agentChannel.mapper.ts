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
 * Maps the agent-channels API onto the domain shape. Twin of the admin
 * console's mapper, with one difference that is the point of it: admin chat
 * ids are an operator's, so this console neither keeps the ones an answer
 * carries (an operator may be signed in here) nor sends any. Left out of a
 * save, the stored ones are kept.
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
      return { type: c.type, config: botToken ? { botToken } : {} };
    });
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
      answers: this.toAnswers(o.answers),
    };
  }

  /** Who the agent answers. A rule that is neither of the two reads `other`. */
  private toAnswers(raw: unknown): IAgentAnswers {
    const o = asRecord(raw);
    return {
      rule: isAnswerRule(o.rule) ? o.rule : 'other',
      runtimeName: typeof o.runtimeName === 'string' ? o.runtimeName : undefined,
      chosen: isAnswerRule(o.chosen) ? o.chosen : undefined,
    };
  }

  private toChannel(raw: unknown): IAgentChannel | null {
    const o = asRecord(raw);
    if (o.type !== 'telegram') return null;
    const config = asRecord(o.config);
    return {
      type: 'telegram',
      config: {
        botTokenSet: config.botTokenSet === true,
        botName: typeof config.botName === 'string' ? config.botName : undefined,
      },
    };
  }
}
