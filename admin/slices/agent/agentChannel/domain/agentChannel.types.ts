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
