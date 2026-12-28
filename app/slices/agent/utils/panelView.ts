// What the agent panel shows under the sheet, read from the address of the
// agent page (CLEAN-248): the chat, the list of this agent's conversations,
// or one closed conversation. It lives in the address so that a reload and
// the browser's Back work, and so that opening another agent, whose address
// carries no query, starts in the chat.
// Pure on purpose: no Vue, no Nuxt aliases, so `bun test` runs it.

export type PanelView =
  | { kind: 'chat' }
  | { kind: 'list' }
  | { kind: 'conversation'; chatId: string };

export interface IPanelLocation {
  path: string;
  query: Record<string, string>;
}

const HISTORY = 'history';

/** A query value as one string: the first of a repeated parameter, or none. */
function single(value: unknown): string | null {
  const first: unknown = Array.isArray(value) ? value[0] : value;
  return typeof first === 'string' && first !== '' ? first : null;
}

/** Anything the address does not spell out as history is the chat. */
export function parsePanelView(query: Record<string, unknown>): PanelView {
  if (single(query.view) !== HISTORY) return { kind: 'chat' };
  const chatId = single(query.chat);
  return chatId ? { kind: 'conversation', chatId } : { kind: 'list' };
}

export function panelLocation(agentId: string, view: PanelView): IPanelLocation {
  const path = `/agents/${encodeURIComponent(agentId)}`;
  if (view.kind === 'list') return { path, query: { view: HISTORY } };
  if (view.kind === 'conversation') {
    return { path, query: { view: HISTORY, chat: view.chatId } };
  }
  return { path, query: {} };
}

/**
 * One step back is the chat: the list of conversations stands beside it
 * (RANCH-137) and is not a step of its own. Nothing is behind the chat.
 */
export function stepBack(view: PanelView): PanelView | null {
  return view.kind === 'chat' ? null : { kind: 'chat' };
}
