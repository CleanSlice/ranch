import type { InjectionKey } from 'vue';

/**
 * What a page offers a visitor who meets an agent's message limit (RANCH-15):
 * the landing's demo chat points at sign-up instead of only a clock. Provided
 * by the page that owns the chat; the limit notice shows it when it is there
 * and nothing otherwise, so the consoles' own chats are unchanged.
 */
export interface ILimitOffer {
  /** Where the link goes, already localised. */
  to: string;
  /** The link's text, already translated. */
  label: string;
}

export const LIMIT_OFFER: InjectionKey<Readonly<{ value: ILimitOffer | null }>> =
  Symbol('bridle-limit-offer');
