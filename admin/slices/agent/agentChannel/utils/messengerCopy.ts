import type { Component } from 'vue';
import { IconBrandTelegram } from '@tabler/icons-vue';
import type { AnswerRule, IAgentAnswers } from '../domain/agentChannel.types';
import type { MessengerType } from './messengers';

/**
 * The admin console's sentences for Connections, and each messenger's mark
 * (RANCH-126). They are this console's own: `messengers.ts` is the same text
 * in both consoles and holds neither. The sentences are those of
 * specs/055-agent-connections/contracts/ui.md.
 */
export interface IMessengerCopy {
  icon: Component;
  /** Under the name of a messenger that is not connected: what it takes. */
  summary: string;
  /** How to get the value its dialog asks for; `command` is what is sent to the provider. */
  guide: (command: string) => string[];
  guideLink: string;
  fieldLabel: string;
  fieldMisshaped: string;
  adminIdsHelp: string;
}

export const MESSENGER_COPY: Record<MessengerType, IMessengerCopy> = {
  telegram: {
    icon: IconBrandTelegram,
    summary: 'One bot token',
    guide: (command) => [
      `Open BotFather in Telegram and send ${command}.`,
      'Pick a name and a username for the bot.',
      'Copy the token BotFather sends back and paste it here.',
    ],
    guideLink: 'Open BotFather in Telegram',
    fieldLabel: 'Bot token',
    fieldMisshaped: 'This does not look like a bot token',
    adminIdsHelp:
      'These chats run the agent from Telegram with every tool it has. Do not put a group here.',
  },
};

/** The two rules an operator chooses between, as the row and the select say them. */
export const ANSWER_WORDS: Record<AnswerRule, string> = {
  everyone: 'Everyone who writes',
  let_in: 'Only people let in',
};

/**
 * How a person gets in, under "Only people let in". `messengerAccess`: the
 * agent's runtime named `messenger_access`, so it takes a code from whoever
 * uses the agent in Ranch; an older runtime takes one from a bot
 * administrator only, and is not promised more.
 */
export function letInHowWords(messengerAccess: boolean): string {
  const how =
    'A person who writes gets a code. Send that code to the agent in its chat to let them in.';
  return messengerAccess
    ? `${how} People who use this agent in Ranch can confirm their own chat the same way.`
    : how;
}

/** Who the bot answers, on a connected row. */
export function answersWords(answers: IAgentAnswers): string {
  if (answers.rule !== 'other') return ANSWER_WORDS[answers.rule];
  return `Set from the agent's chat: ${answers.runtimeName ?? 'unnamed'}. Left as it is until you choose.`;
}

/**
 * Who the bot will answer, in the dialog. Connecting changes nothing of it,
 * and the bot starts with the restart that also applies a choice that waits,
 * so that choice is the one named.
 */
export function willAnswerWords(answers: IAgentAnswers): string {
  const rule = answers.chosen ?? answers.rule;
  if (rule === 'let_in') return 'This agent answers only people let in.';
  if (rule === 'everyone') return 'This agent answers everyone who writes.';
  return `This agent's rule was set from its chat: ${answers.runtimeName ?? 'unnamed'}.`;
}

/**
 * What a change of rule does, said before it is confirmed. The rule is the
 * agent's, so it reaches the visitors of its embed, who are put to it, and of
 * its share link, who are never promised a code: the link lets them in.
 */
export function answerChangeWords(
  rule: AnswerRule,
  alsoDecides: IAgentAnswers['alsoDecides'],
): string {
  const said =
    rule === 'everyone'
      ? [
          "Anyone who finds the bot can talk to the agent. Nobody gets the tools reserved for the agent's administrators; everything else the agent can do is theirs to ask for. Open a bot only on an agent you would put in front of strangers.",
          alsoDecides.embed && 'Its embed starts answering everyone too.',
          alsoDecides.shareLink &&
            'Visitors of its share link, answered as guests with fewer tools until now, are answered as everyone else is.',
        ]
      : [
          'A new person gets a code. People the bot answered until now get one too, except those let in by a code before.',
          alsoDecides.embed && "Visitors of the agent's embed will be asked for a code as well.",
          alsoDecides.shareLink &&
            "Visitors of the agent's share link are still answered, as guests with fewer tools: the link is what lets them in.",
        ];
  return said.filter(Boolean).join(' ');
}

/** The question a change of rule is confirmed under. */
export const ANSWER_CHANGE_TITLE: Record<AnswerRule, string> = {
  everyone: 'Let the bot answer everyone who writes?',
  let_in: 'Let the bot answer only people let in?',
};

/**
 * What disconnecting does, said before it is confirmed. Only a runtime that
 * named `messenger_access` forgets who was let in over the bot; an older one
 * keeps them, so nothing is said of codes for it. It forgets the chats whose
 * record notes the messenger, and a record made by an older runtime notes
 * none: an operator is told, since only they can take such a chat out.
 */
export function disconnectWords(messengerAccess: boolean): string {
  const said = 'The bot stops answering. Admin chat IDs are kept for the next connection.';
  return messengerAccess
    ? `${said} People let in over this bot will need a new code. A chat let in before the agent's runtime noted where it wrote from stays let in: take it out in data/access.json.`
    : said;
}

/** Under the chips, for text that did not become one. */
export function notChatIdsWords(refused: readonly string[]): string {
  return `Not a chat id: ${refused.map((text) => `“${text}”`).join(', ')}. A chat id is a number, for example 123456789.`;
}
