// Which columns of the signed-in console the person has folded (RANCH-137):
// the agents column (to avatars), the conversations column and the agent's
// configuration. This file is the rule; `composables/useConsoleLayout.ts`
// wires it to the browser.
//
// Pure on purpose: no `window`, so `bun test` runs it.

/** `localStorage` key. A view preference: it names no agent and no account. */
export const CONSOLE_LAYOUT_KEY = 'console:layout';

export type ConsoleColumns = 'agents' | 'threads' | 'config';

/** `true` = that column is folded. */
export type IConsoleLayout = Record<ConsoleColumns, boolean>;

export const CONSOLE_COLUMNS: readonly ConsoleColumns[] = ['agents', 'threads', 'config'];

export function defaultConsoleLayout(): IConsoleLayout {
  return { agents: false, threads: false, config: false };
}

/**
 * What was stored, read leniently: anything unreadable, or written by
 * something else, is the default; a field that is not a boolean counts as
 * not folded, and fields this console does not know are left out.
 */
export function parseConsoleLayout(raw: string | null | undefined): IConsoleLayout {
  const layout = defaultConsoleLayout();
  if (!raw) return layout;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return layout;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return layout;
  for (const column of CONSOLE_COLUMNS) {
    layout[column] = (value as Record<string, unknown>)[column] === true;
  }
  return layout;
}

export function serialiseConsoleLayout(layout: IConsoleLayout): string {
  return JSON.stringify({ agents: layout.agents, threads: layout.threads, config: layout.config });
}
