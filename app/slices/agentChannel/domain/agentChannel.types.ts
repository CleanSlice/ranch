// Domain types for an agent's connections in the user console (RANCH-126).
// Twin of `admin/slices/agent/agentChannel/domain/agentChannel.types.ts`,
// without what is an operator's: this console never reads or sends admin
// chat ids, and never changes who the agent answers.

export type IAgentChannel = {
  type: 'telegram';
  config: {
    /**
     * Whether a bot token is stored. The token itself is write-only for
     * everybody (CLEAN-275): no answer carries it or any part of it.
     */
    botTokenSet: boolean;
    /** The bot's username as Telegram gave it at the last save. Read only. */
    botName?: string;
  };
};

/**
 * A channel as it is written. `botToken` omitted keeps the stored token; a
 * new one replaces it, after the API has checked it with Telegram. A channel
 * with none stored needs one. The token cannot be cleared: disconnect.
 */
export type IAgentChannelInput = {
  type: 'telegram';
  config: {
    botToken?: string;
  };
};

/**
 * What a connection is right now, as the state read answers it: the API asks
 * Telegram about the stored token and compares the last save with the agent's
 * last start. A bot that was disconnected and whose removal the agent has not
 * taken yet reads `waiting`, without a name.
 */
export type IChannelState = {
  type: 'telegram';
  state: 'connected' | 'waiting' | 'stopped' | 'refused' | 'unchecked';
  /** The bot's username as Telegram gives it now. */
  botName?: string;
};

/** The two rules an operator chooses between, in the admin console. */
export type AnswerRule = 'everyone' | 'let_in';

/**
 * Who the agent answers, to read. `rule` is what its own store says now;
 * `other` is a rule set from the agent's chat that is neither of the two,
 * named by `runtimeName`. `chosen` is an operator's choice that waits for the
 * agent's next start.
 */
export type IAgentAnswers = {
  rule: AnswerRule | 'other';
  runtimeName?: string;
  chosen?: AnswerRule;
};

/** The state read of one agent. */
export type IAgentChannelState = {
  channels: IChannelState[];
  answers: IAgentAnswers;
};

/**
 * A request the API refused, in its own words. `code` is one of the save's
 * refusals (`CHANNEL_TOKEN_REFUSED` and the like) when it has one; `status`
 * 404 is the API's answer for an agent this account does not manage. The
 * message is empty when the request got no answer at all.
 */
export class AgentChannelRefusal extends Error {
  constructor(
    message: string,
    readonly code: string | null,
    readonly status: number | null,
  ) {
    super(message);
    this.name = 'AgentChannelRefusal';
  }
}
