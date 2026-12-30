import type { IAgentAnswers } from '../domain/agentChannel.types';
import type { MessengerType } from './messengers';

/**
 * The user console's sentences for Connections, as keys (docs/i18n.md), and
 * what each messenger needs beside `messengers.ts`, which is the same text in
 * both consoles and holds neither. The sentences are those of
 * specs/055-agent-connections/contracts/ui.md.
 *
 * `provider`, `tokenSample` and `botUrl` are names and code, the same in
 * every language: they reach a sentence as placeholders, never as part of it.
 */
export interface IMessengerCopy {
  /** Who issues the token. */
  provider: string;
  /** What a token looks like, in the empty field. */
  tokenSample: string;
  /** Where a person opens a bot: its username follows. */
  botUrl: string;
  /** Under the name of a messenger that is not connected: what it takes. */
  summary: string;
  /** How to get the value its step asks for, one key per step. */
  guide: string[];
  guideLink: string;
  fieldLabel: string;
  fieldMisshaped: string;
}

export const MESSENGER_COPY: Record<MessengerType, IMessengerCopy> = {
  telegram: {
    provider: 'BotFather',
    tokenSample: '123456:ABC-DEF...',
    botUrl: 'https://t.me/',
    summary: 'channel.telegram_summary',
    guide: [
      'channel.telegram_step_1',
      'channel.telegram_step_2',
      'channel.telegram_step_3',
    ],
    guideLink: 'channel.telegram_guide_link',
    fieldLabel: 'channel.telegram_token',
    fieldMisshaped: 'channel.telegram_token_misshaped',
  },
};

/** Who the bot answers, on a connected row. This console shows it and offers no change. */
export function answersKey(answers: IAgentAnswers): string {
  return `channel.answers_${answers.rule}`;
}

/**
 * Who the bot will answer, in a messenger's step. Connecting changes nothing
 * of it, and the bot starts with the restart that also applies an operator's
 * choice that waits, so that choice is the one named.
 */
export function willAnswerKey(answers: IAgentAnswers): string {
  return `channel.will_answer_${answers.chosen ?? answers.rule}`;
}

const REFUSAL_KEYS: Record<string, string> = {
  CHANNEL_TOKEN_SHAPE: 'channel.refused_token_shape',
  CHANNEL_TOKEN_REFUSED: 'channel.refused_token_refused',
  CHANNEL_BOT_IN_USE: 'channel.refused_bot_in_use',
  CHANNEL_CHECK_UNREACHABLE: 'channel.refused_check_unreachable',
  RATE_LIMITED: 'channel.refused_rate_limited',
};

/** A sentence of this console's (`key`), one shown as received (`message`), or both. */
export interface IRefusalSaid {
  key: string | null;
  message: string;
}

/** The HTTP status a failed request was answered with, when it was answered. */
export function refusalStatus(error: unknown): number | null {
  const e = (error ?? {}) as { status?: unknown; response?: { status?: unknown } };
  const status = e.status ?? e.response?.status;
  return typeof status === 'number' ? status : null;
}

/**
 * The server's own sentence about a failure, or none. A 401 the api plugin
 * could not recover from is the session-ended dialog's story to tell, so its
 * raw sentence is not echoed beside it (CLEAN-72).
 */
export function serverSaid(error: unknown): string {
  if (refusalStatus(error) === 401) return '';
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === 'string' ? message : '';
}

/**
 * What a request that failed is told with. A refusal whose code this console
 * knows has its own sentence, so it follows the language; anything else is
 * shown as the server sent it. With nothing sent, `fallback` says it.
 */
export function refusalSaid(error: unknown, fallback: string): IRefusalSaid {
  const code = (error as { code?: unknown } | null)?.code;
  const key = typeof code === 'string' ? REFUSAL_KEYS[code] : undefined;
  if (key) return { key, message: '' };
  const message = serverSaid(error);
  return message ? { key: null, message } : { key: fallback, message: '' };
}
