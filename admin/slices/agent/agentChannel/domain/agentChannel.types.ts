// Domain types for an agent's messaging channels. Discriminated union — v1 is
// telegram-only; add variants here as the backend gains support.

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
    adminIds?: string;
  };
};

/**
 * A channel as it is written. `botToken` omitted or empty keeps the stored
 * token (the form is never filled with it); a new one replaces it, after the
 * API has checked it with Telegram. A channel with none stored needs one. The
 * token cannot be cleared: remove the channel. `adminIds` omitted keeps the
 * stored ids, a string sets them, an empty string clears them. The bot's name
 * is not written: the API takes it from Telegram (RANCH-126).
 */
export type IAgentChannelInput = {
  type: 'telegram';
  config: {
    botToken?: string;
    adminIds?: string;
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

/** The two rules an operator chooses between. */
export type AnswerRule = 'everyone' | 'let_in';

/**
 * Who the agent answers. `rule` is what its own store says now; `other` is a
 * rule set from the agent's chat that is neither of the two, named by
 * `runtimeName`. `chosen` is a choice that waits for the agent's next start.
 * The rule is the agent's and not the bot's: `alsoDecides` says whether it
 * has a share link or an embed, whose visitors the rule reaches too.
 */
export type IAgentAnswers = {
  rule: AnswerRule | 'other';
  runtimeName?: string;
  chosen?: AnswerRule;
  alsoDecides: { shareLink: boolean; embed: boolean };
};

/**
 * The state read of one agent. `adminIds` are there with no bot connected
 * too: the ids its next connection gets.
 */
export type IAgentChannelState = {
  channels: IChannelState[];
  adminIds?: string;
  answers: IAgentAnswers;
};
