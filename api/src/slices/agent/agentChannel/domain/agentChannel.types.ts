import type {
  AnswerRuleChoiceTypes,
  IStoreRule,
} from '#/agent/agent/domain/answerRule';

// Discriminated union — extend with `| { type: 'slack'; config: … }` etc.
// when adding new channel types. The runtime reads channel-specific env
// vars (TELEGRAM_BOT_TOKEN, SLACK_BOT_TOKEN, …) — workflow gateway
// flattens this shape into those env vars at workflow submit time.
export type IAgentChannel = {
  type: 'telegram';
  config: {
    botToken: string;
    // The bot's username as Telegram gave it at the last save (RANCH-126).
    botName?: string;
    adminIds?: string;
  };
};

/**
 * A channel as a save names it. What is left out stays as it is stored: the
 * token (nobody can read it back to resend it), the name and the admin chat
 * ids. An empty `adminIds` clears them.
 */
export type IAgentChannelSave = {
  type: 'telegram';
  config: {
    botToken?: string;
    botName?: string;
    adminIds?: string;
  };
};

// In-memory aggregate of the agent's channel configs, keyed by type. The
// on-disk source of truth is the runtime's per-channel layout
// (data/channels/telegram.json — shared with the runtime's ITelegramFile);
// the pre-split flat file (data/channels.json) survives only as a frozen
// read-only fallback for agents configured before the convergence.
export interface IChannelsFile {
  telegram?: ITelegramFileEntry;
}

export interface ITelegramFileEntry {
  botToken?: string;
  botName?: string;
  adminIds?: string;
  // When the token or the admin chat ids last changed, or the bot was
  // disconnected: ISO time. Compared with the agent's last deploy start to
  // say whether the running agent has taken the change (RANCH-126).
  savedAt?: string;
  // Tombstone: channel explicitly removed. Blocks the legacy fallback here
  // and the env fallback in the runtime (the pod env keeps the old token
  // until the next redeploy). Holds no credentials; the admin chat ids stay
  // beside it, for the next connect.
  removed?: boolean;
  // When the bot was last disconnected: ISO time. The runtime drops the
  // people let in over this messenger before it, so a bot connected again
  // does not answer the people of the one before. Written at a disconnect
  // and kept through every later save; the runtime only reads it (RANCH-126).
  forgetBefore?: string;
  // Runtime-owned group registry — the API must preserve it verbatim when
  // rewriting config fields (read-modify-write, never clobber).
  groups?: Record<string, unknown>;
}

/**
 * Who a save or a read is made for. `accountKey` is what the caps count by:
 * the person, or the calling agent when the assistant acts for itself.
 * `isOperator` is an Owner or Admin: in a tool, the standing of the party
 * the call is made for, never of the assistant's own token.
 */
export interface IChannelCaller {
  accountKey: string;
  isOperator: boolean;
}

/** The states a connection can be in; ChannelStateService decides which. */
export const CHANNEL_STATES = [
  'connected',
  'waiting',
  'stopped',
  'refused',
  'unchecked',
] as const;

export type ChannelStateTypes = (typeof CHANNEL_STATES)[number];

/**
 * Who the agent answers (RANCH-126): `rule` is what its own store says now,
 * with `runtimeName` when that is neither of the two an operator chooses.
 */
export interface IAgentAnswers extends IStoreRule {
  /** The choice that waits for the agent's next start; absent when none does. */
  chosen?: AnswerRuleChoiceTypes;
  /** The rule is the agent's: it decides these visitors too, where it has them. */
  alsoDecides: { shareLink: boolean; embed: boolean };
}

export interface IAgentChannelState {
  channels: {
    type: 'telegram';
    state: ChannelStateTypes;
    /** The username Telegram gives now; absent when it was not asked or did not say. */
    botName?: string;
  }[];
  /** For an operator only, and with no bot connected too. */
  adminIds?: string;
  /** For whoever manages the agent, and with no bot connected too. */
  answers: IAgentAnswers;
}
