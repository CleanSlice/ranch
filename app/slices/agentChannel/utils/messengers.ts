/**
 * The messengers an agent can be connected to. The Connections screen draws
 * one row and one dialog per entry, so the next messenger is an entry here
 * and its sentences: the screen, the list and the other dialogs do not change.
 *
 * `guideUrl` is the provider's own page where its token is made,
 * `guideCommand` what is sent there, `guideSteps` how many steps its guide
 * has, and `field` the one value its dialog asks for.
 *
 * This file has no imports and no sentences: the consoles hold the same
 * text, and a test compares the copies. A console's own words and the
 * messenger's mark live beside it, per console.
 */
export const MESSENGERS = [
  {
    type: 'telegram',
    name: 'Telegram',
    guideUrl: 'https://t.me/BotFather',
    guideCommand: '/newbot',
    guideSteps: 3,
    field: 'botToken',
  },
] as const;

export type IMessenger = (typeof MESSENGERS)[number];
export type MessengerType = IMessenger['type'];

/** A type is one of the entries, so there is always one. */
export function messengerOf(type: MessengerType): IMessenger {
  return MESSENGERS.find((messenger) => messenger.type === type) as IMessenger;
}
