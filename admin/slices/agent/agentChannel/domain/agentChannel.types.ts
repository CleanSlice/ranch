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
    botName?: string;
    adminIds?: string;
  };
  // Live state reported by the runtime via the channels endpoint. null (or
  // absent) = unknown — the agent hasn't reported status yet; distinct from
  // false, which means the last start attempt failed (see statusReason).
  connected?: boolean | null;
  statusReason?: string | null;
  statusUpdatedAt?: number | null;
};

/**
 * A channel as it is written. `botToken` omitted or empty keeps the stored
 * token (the form is never filled with it); a new one replaces it. A channel
 * with none stored needs one. The token cannot be cleared: remove the channel.
 */
export type IAgentChannelInput = {
  type: 'telegram';
  config: {
    botToken?: string;
    botName?: string;
    adminIds?: string;
  };
};
